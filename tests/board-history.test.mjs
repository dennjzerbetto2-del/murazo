import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

async function until(predicate) {
  for (let i = 0; i < 250; i += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("board history did not finish saving");
}

test("board history groups gestures and preserves concurrent edits on SQLite", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "murazo-board-history-"));
  const keys = ["MURAZO_DB", "MURAZO_DATABASE_URL", "MURAZO_ADMIN_PASSWORD"];
  const env = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.MURAZO_DB = join(temp, "board.db");
  delete process.env.MURAZO_DATABASE_URL;
  process.env.MURAZO_ADMIN_PASSWORD = "only-used-on-this-test-database";

  const { createAdminToken } = await import("../src/lib/admin-auth.ts");
  const { subscribeBoard } = await import("../src/lib/board-events.ts");
  const { startBoardSync } = await import("../src/lib/board-sync.ts");
  const { createBoard, getBoard, listBoardOps, saveBoard, applyBoardOps } = await import("../src/lib/db.ts");
  const { POST } = await import("../src/app/api/boards/[id]/ops/route.ts");
  const { useBoardStore } = await import("../src/store/useBoardStore.ts");
  const state = useBoardStore.getState;
  const token = createAdminToken();
  const original = { fetch: globalThis.fetch, EventSource: globalThis.EventSource, window: globalThis.window };
  let stream;
  let stopSync;
  let unsubscribe;

  t.after(async () => {
    stopSync?.();
    unsubscribe?.();
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
    const driver = await globalThis.__murazoDbDriver;
    await driver?.close();
    delete globalThis.__murazoDbDriver;
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(temp, { recursive: true, force: true });
  });

  globalThis.EventSource = class {
    constructor() { stream = { onmessage: (event) => this.onmessage?.(event) }; }
    addEventListener() {}
    close() { stream = undefined; }
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const board = await createBoard("Board history");
  await saveBoard(board.id, { elements: [{
    id: "text", type: "text", x: 0, y: 0, width: 120, height: 100, text: "Original", fill: "#fff", fontSize: 24,
  }] });
  const persisted = await getBoard(board.id);
  state().setIdentity("admin", null);
  state().hydrateBoard(persisted);

  const submissions = [];
  let dropHistoryResponse = true;
  let historyRevision;
  globalThis.fetch = async (input, options) => {
    const ops = JSON.parse(options.body).ops;
    const response = await POST(new Request(new URL(input, "http://localhost:3000"), options), {
      params: Promise.resolve({ id: board.id }),
    });
    submissions.push(ops);
    if (dropHistoryResponse && ops[0].kind === "history") {
      dropHistoryResponse = false;
      assert.ok(response.ok);
      historyRevision = (await getBoard(board.id)).rev;
      throw new Error("simulate a response lost after commit");
    }
    return response;
  };
  unsubscribe = subscribeBoard(board.id, (event) => {
    if (event.op.kind !== "reset") stream?.onmessage?.({ data: JSON.stringify(event) });
  });
  stopSync = startBoardSync(board.id, persisted.rev, token);
  const read = async (id) => (await getBoard(board.id)).elements.find((el) => el.id === id);
  const settle = () => until(() => !state().history.pending && state().saveStatus === "saved");
  const run = async (direction) => {
    state().runBoardHistory(direction);
    assert.ok(state().history.pending, "a history command was queued");
    await settle();
  };

  state().beginElementDrag("text");
  state().updateElement("text", { x: 12, y: 8 });
  state().updateElement("text", { x: 30, y: 16 });
  state().endElementDrag("text");
  assert.equal(state().history.past.length, 1);
  // Undo must wait for the public write even if clicked before the debounce executes.
  await run("undo");
  assert.deepEqual(submissions.slice(0, 3).map((ops) => ops.map((op) => op.kind)), [
    ["upsert", "upsert"], ["history"], ["history"],
  ]);
  assert.equal(submissions[1][0].requestId, submissions[2][0].requestId);
  assert.equal((await getBoard(board.id)).rev, historyRevision);
  assert.equal(state().history.future.length, 1);
  assert.equal((await read("text")).x, 0);
  assert.equal(state().elements.text.y, 0);
  await run("redo");
  assert.equal((await read("text")).x, 30);

  state().updateElement("text", { text: "My edit" });
  await settle();
  const admin = { kind: "admin", ownerId: "admin" };
  const remoteUpdate = async (fields) => applyBoardOps(board.id, "remote-client", [{
    kind: "upsert", element: { ...await read("text"), ...fields },
  }], admin);
  // Neither remote update is delivered to the browser's simulated SSE stream.
  await remoteUpdate({ width: 200 });
  await run("undo");
  assert.equal((await read("text")).text, "Original");
  assert.equal((await read("text")).width, 200);
  assert.equal(state().elements.text.width, 200);

  await run("redo");
  const concurrent = await remoteUpdate({ text: "Remote edit" });
  const revBeforeUndo = (await getBoard(board.id)).rev;
  await run("undo");
  assert.equal((await read("text")).text, "Remote edit");
  assert.equal((await getBoard(board.id)).rev, revBeforeUndo);
  assert.match(state().history.notice.text, /saltata/);
  stream?.onmessage?.({ data: JSON.stringify(concurrent.events[0]) });
  assert.equal(state().elements.text.text, "Remote edit");

  // If the conflict is already visible locally, no request is sent.
  state().updateElement("text", { text: "Another local edit" });
  await settle();
  state().applyRemoteElement({ ...state().elements.text, text: "Already visible" });
  const beforeLocalConflict = submissions.length;
  state().runBoardHistory("undo");
  assert.equal(state().history.pending, null);
  assert.equal(submissions.length, beforeLocalConflict);
  assert.equal(state().elements.text.text, "Already visible");

  const noteId = state().addSticky({ x: 3, y: 5 });
  await settle();
  state().updateElement(noteId, { text: "Note" });
  await settle();
  state().removeElement(noteId);
  await settle();
  await run("undo");
  const restored = (await getBoard(board.id)).elements.find((el) => el.type === "sticky");
  assert.notEqual(restored.id, noteId);
  assert.equal(restored.text, "Note");
  await run("undo");
  assert.equal((await read(restored.id)).text, "New note");
  await run("undo");
  assert.equal(await read(restored.id), undefined);
  const stale = await applyBoardOps(board.id, "late", [{ kind: "upsert", element: { ...restored, id: noteId } }], admin);
  assert.equal(stale.events[0].op.kind, "delete");
  assert.equal(await read(noteId), undefined);
  assert.ok((await listBoardOps(board.id, 0)).every((event) => event.op.kind !== "history"));
});
