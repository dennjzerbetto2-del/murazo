import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const directory = await mkdtemp(join(tmpdir(), "murazo-legacy-sync-"));
process.env.MURAZO_DB = join(directory, "test.db");
delete process.env.MURAZO_DATABASE_URL;
delete process.env.DATABASE_URL;
process.env.MURAZO_ADMIN_PASSWORD = "legacy-sync-test";

const { GET: readBoard, PUT } = await import("../src/app/api/boards/[id]/route.ts");
const { GET: openEvents } = await import("../src/app/api/boards/[id]/events/route.ts");
const { createAdminToken } = await import("../src/lib/admin-auth.ts");
const { publishBoardEvent } = await import("../src/lib/board-events.ts");
const { applyBoardOps, createBoard, getDbDriver, saveBoard } = await import("../src/lib/db.ts");

after(async () => {
  await (await getDbDriver()).close();
  await rm(directory, { recursive: true, force: true });
});

const url = (id) => `http://localhost/api/boards/${id}`;
const context = (id) => ({ params: Promise.resolve({ id }) });
const element = (id) => ({ id, type: "drawing", x: 0, y: 0, points: [0, 0, 40, 40],
  stroke: "#000000", strokeWidth: 3, opacity: 1, mode: "pen" });
const admin = { kind: "admin", ownerId: "admin" };

async function putBoard(id, payload) {
  return PUT(new Request(url(id), {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${createAdminToken()}`,
    },
    body: JSON.stringify(payload),
  }), context(id));
}

async function snapshot(id) {
  return (await readBoard(new Request(url(id)), context(id))).json();
}

async function connect(t, id, since) {
  const request = new Request(`${url(id)}/events`, {
    headers: { "Last-Event-ID": String(since) },
  });
  const response = await openEvents(request, context(id));
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  t.after(() => reader.cancel());
  let buffer = "";
  const decoder = new TextDecoder();
  const next = async () => {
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
      const data = message.split("\n").find((line) => line.startsWith("data: "));
      return data ? JSON.parse(data.slice(6)) : message;
    } finally {
      clearTimeout(timeout);
    }
  };
  return { next };
}

test("il PUT legacy sincronizza lo snapshot ordinato in diretta e dopo la riconnessione", async (t) => {
  const { id } = await createBoard("Prima");
  const guest = { kind: "guest", ownerId: "guest-for-test" };
  const initial = await applyBoardOps(id, "guest", [
    { kind: "upsert", element: element("keep") },
    { kind: "upsert", element: element("remove") },
  ], guest);
  assert.equal(initial.status, "ok");
  const before = await snapshot(id);
  const live = await connect(t, id, before.rev);
  assert.equal(await live.next(), ": connected");

  const response = await putBoard(id, {
    title: "Dopo", elements: [element("new"), { ...element("keep"), x: 12 }],
    viewport: { x: 12, y: 16, scale: 2 },
  });
  assert.equal(response.status, 200);
  const { ok, updatedAt } = await response.json();
  assert.equal(ok, true);
  assert.equal(typeof updatedAt, "number");

  const liveEvent = await live.next();
  assert.equal(liveEvent.op.kind, "reset");
  assert.ok(liveEvent.seq > before.rev);
  assert.equal(liveEvent.op.title, "Dopo");
  assert.deepEqual(liveEvent.op.order, ["new", "keep"]);
  assert.equal(liveEvent.op.elements[1].ownerId, guest.ownerId);
  assert.equal(liveEvent.op.elements[1].x, 12);
  assert.equal("viewport" in liveEvent.op, false);
  assert.equal((await snapshot(id)).rev, liveEvent.seq);

  const late = await applyBoardOps(id, "old-client", [
    { kind: "upsert", element: element("remove") },
    { kind: "title", title: "Titolo più recente" },
  ], admin);
  assert.equal(late.status, "ok");
  for (const event of late.events) publishBoardEvent(id, event);
  assert.deepEqual((await live.next()).op, { kind: "delete", id: "remove" });
  assert.deepEqual((await live.next()).op, { kind: "title", title: "Titolo più recente" });

  const reconnect = await connect(t, id, before.rev);
  const replay = await reconnect.next();
  assert.equal(replay.op.kind, "reset");
  assert.equal(replay.op.title, "Titolo più recente");
  assert.deepEqual(replay.op.order, ["new", "keep"]);
  assert.equal(replay.seq, late.events.at(-1).seq);
  assert.equal(await reconnect.next(), ": connected");

  const viewportOnly = await putBoard(id, { viewport: { x: 4, y: 5, scale: 1 } });
  assert.equal(viewportOnly.status, 200);
  assert.equal((await snapshot(id)).rev, replay.seq);
});

test("lo stream non perde il salvataggio legacy se la notifica arriva fuori ordine", async (t) => {
  const { id, rev } = await createBoard("Prima");
  const live = await connect(t, id, rev);
  assert.equal(await live.next(), ": connected");

  const legacy = await saveBoard(id, { title: "Titolo legacy" });
  const later = await applyBoardOps(id, "later", [{ kind: "upsert", element: element("after") }], admin);
  assert.equal(later.status, "ok");
  const newer = later.events[0];
  assert.ok(legacy.event.seq < newer.seq);
  publishBoardEvent(id, newer);
  assert.equal((await live.next()).seq, newer.seq);
  publishBoardEvent(id, legacy.event);

  const recovered = await live.next();
  assert.equal(recovered.seq, newer.seq);
  assert.equal(recovered.op.kind, "reset");
  assert.equal(recovered.op.title, "Titolo legacy");
  assert.deepEqual(recovered.op.order, ["after"]);
});
