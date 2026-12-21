import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

async function until(predicate) {
  for (let i = 0; i < 300; i += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail("timed out waiting for board sync");
}

test("large boards send bounded writes and isolate permanent failures", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "murazo-board-sync-"));
  const oldDb = process.env.MURAZO_DB;
  const oldPostgresUrl = process.env.MURAZO_DATABASE_URL;
  const oldPassword = process.env.MURAZO_ADMIN_PASSWORD;
  process.env.MURAZO_DB = join(temp, "board.db");
  delete process.env.MURAZO_DATABASE_URL;
  process.env.MURAZO_ADMIN_PASSWORD = "only-used-on-this-test-database";

  const { createAdminToken } = await import("../src/lib/admin-auth.ts");
  const { subscribeBoard } = await import("../src/lib/board-events.ts");
  const { startBoardSync } = await import("../src/lib/board-sync.ts");
  const { createBoard, getBoard, listBoardOps, saveBoard } = await import("../src/lib/db.ts");
  const { POST } = await import("../src/app/api/boards/[id]/ops/route.ts");
  const { useBoardStore } = await import("../src/store/useBoardStore.ts");
  const readStore = useBoardStore.getState;
  const token = createAdminToken();
  const originalFetch = globalThis.fetch;
  const originalSource = globalThis.EventSource;
  const originalWindow = globalThis.window;
  let activeSource;
  let stopSync;
  let unsubscribe;

  t.after(async () => {
    stopSync?.();
    unsubscribe?.();
    globalThis.fetch = originalFetch;
    if (originalSource === undefined) delete globalThis.EventSource;
    else globalThis.EventSource = originalSource;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    const driver = await globalThis.__murazoDbDriver;
    await driver?.close();
    delete globalThis.__murazoDbDriver;
    if (oldDb === undefined) delete process.env.MURAZO_DB;
    else process.env.MURAZO_DB = oldDb;
    if (oldPostgresUrl === undefined) delete process.env.MURAZO_DATABASE_URL;
    else process.env.MURAZO_DATABASE_URL = oldPostgresUrl;
    if (oldPassword === undefined) delete process.env.MURAZO_ADMIN_PASSWORD;
    else process.env.MURAZO_ADMIN_PASSWORD = oldPassword;
    await rm(temp, { recursive: true, force: true });
  });

  globalThis.EventSource = class {
    constructor() { activeSource = { onmessage: (event) => this.onmessage?.(event) }; }
    addEventListener() {}
    close() { activeSource = undefined; }
  };
  const handlers = new Map();
  globalThis.window = {
    addEventListener(type, handler) { handlers.set(type, handler); },
    removeEventListener(type) { handlers.delete(type); },
  };

  const board = await createBoard("Original title");
  const elements = Array.from({ length: 5_000 }, (_, i) => ({
    id: `item-${i}`, type: "sticky", x: 0, y: 0, width: 120, height: 100, text: "", fill: "#fff",
  }));
  await saveBoard(board.id, { elements });
  const persisted = await getBoard(board.id);
  readStore().setIdentity("admin", null);
  readStore().hydrateBoard(persisted);

  const submissions = [];
  let transientFailure = false;
  globalThis.fetch = async (input, options) => {
    const body = JSON.parse(options.body);
    const response = transientFailure
      ? new Response(null, { status: 429 })
      : await POST(new Request(new URL(input, "http://localhost:3000"), options), {
          params: Promise.resolve({ id: board.id }),
        });
    transientFailure = false;
    submissions.push({ ops: body.ops, status: response.status });
    return response;
  };

  unsubscribe = subscribeBoard(board.id, (event) => {
    activeSource?.onmessage?.({ data: JSON.stringify(event) });
  });
  stopSync = startBoardSync(board.id, persisted.rev, token);

  const id = readStore().addSticky({ x: 20, y: 20 });
  await until(() => submissions.length === 1 && readStore().saveStatus === "saved");
  assert.deepEqual(submissions[0].ops.map((op) => op.kind), ["upsert"]);
  assert.equal(submissions[0].status, 200);
  assert.equal((await getBoard(board.id)).elements.length, 5_001);

  readStore().sendToBack(id);
  await until(() => submissions.length === 2 && readStore().saveStatus === "saved");
  assert.deepEqual(submissions[1].ops, [{ kind: "move", id, position: "back" }]);
  assert.equal((await getBoard(board.id)).elements[0].id, id);

  readStore().bringForward(id);
  readStore().bringForward(id);
  await until(() => submissions.length === 3 && readStore().saveStatus === "saved");
  assert.deepEqual(
    (await getBoard(board.id)).elements.slice(0, 4).map((el) => el.id),
    ["item-0", "item-1", id, "item-2"],
  );
  assert.equal(readStore().order[2], id);
  const lastOrder = (await listBoardOps(board.id, 0)).at(-1).op;
  assert.equal(lastOrder.kind, "order");
  assert.equal(lastOrder.order[2], id);

  const oversized = "x".repeat(501);
  readStore().setBoardTitle(oversized);
  readStore().updateElement(id, { x: 33 });
  await until(() => submissions.length === 6 && readStore().saveStatus === "unsaved");
  assert.deepEqual(submissions.slice(3).map((entry) => entry.status), [400, 400, 200]);
  assert.equal((await getBoard(board.id)).elements.find((el) => el.id === id).x, 33);
  assert.equal((await getBoard(board.id)).title, "Original title");
  assert.equal(readStore().boardTitle, oversized);
  const leave = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  handlers.get("beforeunload")(leave);
  assert.ok(leave.defaultPrevented);

  transientFailure = true;
  readStore().updateElement(id, { x: 51 });
  await until(() => submissions.length === 8);
  assert.deepEqual(submissions.slice(6).map((entry) => entry.status), [429, 200]);
  assert.equal((await getBoard(board.id)).elements.find((el) => el.id === id).x, 51);
  assert.equal(readStore().saveStatus, "unsaved");

  readStore().setBoardTitle("Corrected title");
  await until(() => submissions.length === 9 && readStore().saveStatus === "saved");
  assert.equal((await getBoard(board.id)).title, "Corrected title");
});
