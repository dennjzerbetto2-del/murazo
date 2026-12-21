import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const drawing = {
  id: "original-stroke",
  type: "drawing",
  x: 0,
  y: 0,
  points: [0, 0, 10, 10],
  stroke: "#000000",
  strokeWidth: 3,
  opacity: 1,
  mode: "pen",
};
const principal = { kind: "guest", ownerId: "drawing-author" };

test("drawing undo and redo survive tombstones without losing earlier history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "murazo-drawing-"));
  const oldDb = process.env.MURAZO_DB;
  const oldPostgresUrl = process.env.MURAZO_DATABASE_URL;
  process.env.MURAZO_DB = join(dir, "board.db");
  delete process.env.MURAZO_DATABASE_URL;

  try {
    const { applyBoardOps, createBoard, getBoard } = await import("../src/lib/db.ts");
    const { useBoardStore } = await import("../src/store/useBoardStore.ts");
    const { useDrawingStore } = await import("../src/store/useDrawingStore.ts");
    const board = await createBoard("Drawing test");
    useBoardStore.getState().hydrateBoard({ id: board.id, title: board.title, viewport: board.viewport, elements: [] });
    useBoardStore.getState().setIdentity("guest", principal.ownerId);
    useDrawingStore.getState().clearHistory();

    const persist = async (action, expectedLocalCount) => {
      const before = useBoardStore.getState().elements;
      action();
      const after = useBoardStore.getState().elements;
      assert.equal(Object.keys(after).length, expectedLocalCount);
      const ops = [
        ...Object.keys(before).filter((id) => !after[id]).map((id) => ({ kind: "delete", id })),
        ...Object.values(after).filter((el) => before[el.id] !== el).map((element) => ({ kind: "upsert", element })),
      ];
      assert.ok(ops.length);
      const result = await applyBoardOps(board.id, "drawing-client", ops, principal);
      assert.equal(result.status, "ok");
      const persisted = (await getBoard(board.id)).elements;
      assert.deepEqual(persisted, Object.values(after));
      return persisted[0]?.id;
    };

    const originalId = await persist(() => {
      useBoardStore.getState().addElement(drawing);
      const element = useBoardStore.getState().elements[drawing.id];
      useDrawingStore.getState().pushEntry({ before: { [drawing.id]: null }, after: { [drawing.id]: element } });
    }, 1);

    await persist(() => useDrawingStore.getState().undo(), 0);
    const firstRestoredId = await persist(() => useDrawingStore.getState().redo(), 1);
    assert.notEqual(firstRestoredId, originalId);

    await persist(() => {
      const stroke = useBoardStore.getState().elements[firstRestoredId];
      useBoardStore.getState().applyLocalElements({ [firstRestoredId]: null });
      useDrawingStore.getState().pushEntry({
        before: { [firstRestoredId]: stroke },
        after: { [firstRestoredId]: null },
      });
    }, 0);

    const erasedRestoredId = await persist(() => useDrawingStore.getState().undo(), 1);
    assert.notEqual(erasedRestoredId, firstRestoredId);
    await persist(() => useDrawingStore.getState().undo(), 0);
    const secondRestoredId = await persist(() => useDrawingStore.getState().redo(), 1);
    assert.notEqual(secondRestoredId, erasedRestoredId);
    await persist(() => useDrawingStore.getState().redo(), 0);

    // Non riabilita gli upsert in ritardo con un id cancellato.
    const replay = await applyBoardOps(board.id, "delayed-client", [{ kind: "upsert", element: drawing }], principal);
    assert.equal(replay.status, "ok");
    assert.equal(replay.events[0].op.kind, "delete");
    assert.deepEqual((await getBoard(board.id)).elements, []);
  } finally {
    const driver = await globalThis.__murazoDbDriver;
    await driver?.close();
    delete globalThis.__murazoDbDriver;
    if (oldDb === undefined) delete process.env.MURAZO_DB;
    else process.env.MURAZO_DB = oldDb;
    if (oldPostgresUrl !== undefined) process.env.MURAZO_DATABASE_URL = oldPostgresUrl;
    await rm(dir, { recursive: true, force: true });
  }
});
