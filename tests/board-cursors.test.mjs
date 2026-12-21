import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const directory = await mkdtemp(join(tmpdir(), "murazo-board-cursors-"));
process.env.MURAZO_DB = join(directory, "cursors.db");
delete process.env.MURAZO_DATABASE_URL;
delete process.env.DATABASE_URL;

const { POST: postCursor } = await import("../src/app/api/boards/[id]/cursors/route.ts");
const { GET: openEvents } = await import("../src/app/api/boards/[id]/events/route.ts");
const { POST: openPresence } = await import("../src/app/api/boards/[id]/sessions/route.ts");
const { DELETE: leavePresence, PATCH: renamePresence } = await import("../src/app/api/sessions/[id]/route.ts");
const { applyBoardOps, createBoard, getBoardRev, getDbDriver, listBoardOps } = await import("../src/lib/db.ts");
const { publishBoardEvent } = await import("../src/lib/board-events.ts");
const { expireBoardCursors, subscribeBoardCursors } = await import("../src/lib/board-cursor-presence.ts");
const { CURSOR_TTL_MS } = await import("../src/lib/board-cursor-protocol.ts");
const { screenToCursorPoint, cursorPointToScreen, listenToBoardCursors, receiveBoardCursor } =
  await import("../src/lib/board-cursor-client.ts");

after(async () => {
  expireBoardCursors(Date.now() + 61_000);
  await (await getDbDriver()).close();
  await rm(directory, { recursive: true, force: true });
});

const boardUrl = (id) => `http://localhost/api/boards/${id}`;
const context = (id) => ({ params: Promise.resolve({ id }) });
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

async function joinBoard(id, name) {
  const response = await openPresence(new Request(`${boardUrl(id)}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }), context(id));
  assert.equal(response.status, 201);
  return response.json();
}

async function connect(t, id, since = 0) {
  const response = await openEvents(new Request(`${boardUrl(id)}/events`, {
    headers: { "Last-Event-ID": String(since) },
  }), context(id));
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  t.after(() => reader.cancel());
  const decoder = new TextDecoder();
  let buffer = "";
  return async () => {
    const timeout = setTimeout(() => { void reader.cancel(); }, 2_000);
    try {
      while (!buffer.includes("\n\n")) {
        const { value, done } = await reader.read();
        assert.equal(done, false, "lo stream SSE si è chiuso senza l'evento atteso");
        buffer += decoder.decode(value, { stream: true });
      }
      const end = buffer.indexOf("\n\n");
      const message = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      return message;
    } finally {
      clearTimeout(timeout);
    }
  };
}

function unpackCursor(frame) {
  const lines = frame.split("\n");
  assert.equal(lines.length, 2, "gli eventi cursore non devono impostare Last-Event-ID");
  assert.equal(lines[0], "event: cursor");
  assert.ok(lines[1].startsWith("data: "));
  return JSON.parse(lines[1].slice(6));
}

function postPosition(id, token, body) {
  return postCursor(new Request(`${boardUrl(id)}/cursors`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...bearer(token) },
    body: JSON.stringify(body),
  }), context(id));
}

test("cursori nominativi effimeri su SSE senza cambiare revisione o storico", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const startedAt = now;
  const board = await createBoard("Cursor test");
  const other = await createBoard("Other board");
  const { session, token } = await joinBoard(board.id, "Dennj test");
  const competing = await joinBoard(board.id, "Altro");
  const events = await connect(t, board.id);
  assert.equal(await events(), ": connected");
  const otherEvents = [];
  t.after(subscribeBoardCursors(other.id, (event) => otherEvents.push(event)));
  const update = { sessionId: session.id, seq: 1, point: { x: 25.5, y: -70 } };

  assert.equal((await postPosition(board.id, competing.token, update)).status, 404);
  assert.equal((await postPosition(other.id, token, update)).status, 404);
  assert.equal((await postPosition(board.id, "", update)).status, 401);
  assert.equal((await postPosition(board.id, token, { ...update, point: { x: 1e15, y: 0 } })).status, 400);
  assert.equal((await postPosition(board.id, token, { ...update, oversized: "x".repeat(513) })).status, 400);
  assert.equal((await postPosition(board.id, token, { ...update, name: "Falso", color: "red" })).status, 204);
  assert.deepEqual(unpackCursor(await events()), {
    kind: "move", sessionId: session.id, name: session.name, color: session.color, point: update.point,
  });
  assert.deepEqual(otherEvents, []);
  assert.equal(await getBoardRev(board.id), 0);
  assert.deepEqual(await listBoardOps(board.id, 0), []);

  await postPosition(board.id, token, update); // duplicato
  await postPosition(board.id, token, { ...update, seq: 2, point: { x: 31, y: 30 } });
  const persistent = await applyBoardOps(board.id, "test-admin", [
    { kind: "title", title: "Persistent" },
  ], { kind: "admin", ownerId: "admin" });
  assert.equal(persistent.status, "ok");
  for (const event of persistent.events) publishBoardEvent(board.id, event);
  assert.match(await events(), /^id: \d+\ndata: .*"title":"Persistent"/);

  const changedName = await renamePresence(new Request(`http://localhost/api/sessions/${session.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...bearer(token) },
    body: JSON.stringify({ name: "Aggiornato" }),
  }), context(session.id));
  assert.equal(changedName.status, 200);
  now += 110;
  await postPosition(board.id, token, { ...update, seq: 3 });
  assert.equal(unpackCursor(await events()).name, "Aggiornato");
  const persistedSession = await (await getDbDriver()).get("SELECT last_seen_at FROM sessions WHERE id = ?", [session.id]);
  assert.equal(Number(persistedSession.last_seen_at), startedAt, "un cursore non prolunga l'heartbeat");

  await postPosition(board.id, token, { ...update, seq: 4, point: null });
  assert.deepEqual(unpackCursor(await events()), { kind: "leave", sessionId: session.id });
  now += 110;
  await postPosition(board.id, token, { ...update, seq: 3 }); // movimento in volo prima dell'uscita
  const returning = await connect(t, board.id, 0);
  assert.match(await returning(), /^id: \d+\ndata: .*"title":"Persistent"/);
  assert.equal(await returning(), ": connected");

  await postPosition(board.id, token, { ...update, seq: 5 });
  assert.equal(unpackCursor(await events()).kind, "move");
  assert.equal(unpackCursor(await returning()).kind, "move");
  expireBoardCursors(Date.now() + CURSOR_TTL_MS);
  assert.equal(unpackCursor(await events()).kind, "leave");
  assert.equal(unpackCursor(await returning()).kind, "leave");

  now += 110;
  await postPosition(board.id, token, { ...update, seq: 6 });
  assert.equal(unpackCursor(await events()).kind, "move");
  const leave = await leavePresence(new Request(`http://localhost/api/sessions/${session.id}`, {
    method: "DELETE", headers: bearer(token),
  }), context(session.id));
  assert.equal(leave.status, 200);
  assert.equal(unpackCursor(await events()).kind, "leave");
  assert.equal((await postPosition(board.id, token, { ...update, seq: 7 })).status, 404);

  await (await getDbDriver()).run("UPDATE sessions SET last_seen_at = 0 WHERE id = ?", [competing.session.id]);
  assert.equal((await postPosition(board.id, competing.token, { ...update, sessionId: competing.session.id })).status, 404);
  assert.equal(await getBoardRev(board.id), persistent.events.at(-1).seq);
  assert.equal((await listBoardOps(board.id, 0)).length, 1);
});

test("coordinate indipendenti da pan e zoom e ascoltatori isolati per board", () => {
  const viewerA = { x: 100, y: 40, scale: 2 };
  const viewerB = { x: -40, y: 16, scale: 0.5 };
  const point = screenToCursorPoint({ x: 150, y: 80 }, viewerA);
  assert.deepEqual(point, { x: 25, y: 20 });
  assert.deepEqual(cursorPointToScreen(point, viewerB), { x: -27.5, y: 26 });
  assert.equal(screenToCursorPoint({ x: Infinity, y: 0 }, viewerA), null);

  const observed = [];
  const unsubscribe = listenToBoardCursors("board-a", (event) => observed.push(event));
  const leave = { kind: "leave", sessionId: "session-a" };
  receiveBoardCursor("board-b", leave);
  receiveBoardCursor("board-a", leave);
  unsubscribe();
  receiveBoardCursor("board-a", leave);
  assert.deepEqual(observed, [leave]);
});
