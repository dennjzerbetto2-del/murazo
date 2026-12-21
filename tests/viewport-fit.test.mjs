import assert from 'node:assert/strict';
import test from 'node:test';
import { fitViewport, viewportBoardBounds, viewportElementBounds } from '../src/lib/viewport-fit.ts';

test('inquadra un frame in coordinate negative, includendo il titolo e il margine', () => {
  const frame = {
    id: 'fr', type: 'frame', x: -700, y: -340, width: 400, height: 200, title: 'Piano', stroke: '#000',
  };
  const bounds = viewportElementBounds(frame, { fr: frame });
  assert.deepEqual(bounds, { minX: -701, minY: -361, maxX: -299, maxY: -139 });
  const { x, y, scale } = fitViewport(bounds, { width: 800, height: 600 });
  assert.ok(Math.abs((x + bounds.minX * scale) - 64) < 1e-8);
  assert.ok(Math.abs((x + bounds.maxX * scale) - 736) < 1e-8);
  assert.ok(y + bounds.minY * scale >= 64);
  assert.ok(y + bounds.maxY * scale <= 536);
});

test('inquadra tutti gli elementi, comprese linee collegate e disegni', () => {
  const items = {
    rect: { id: 'rect', type: 'rect', x: 120, y: 200, width: 20, height: 40, strokeWidth: 2 },
    line: {
      id: 'line', type: 'line', x: 0, y: 0, points: [9999, 0, 340, 220],
      startId: 'rect', strokeWidth: 4, arrowEnd: false,
    },
    drawing: { id: 'drawing', type: 'drawing', x: 0, y: 0, points: [-250, -90, -180, -10], strokeWidth: 8 },
  };
  assert.deepEqual(viewportBoardBounds(items), { minX: -254, minY: -94, maxX: 342, maxY: 241 });
});

test('rispetta lo zoom minimo e massimo del canvas', () => {
  const screen = { width: 800, height: 600 };
  assert.deepEqual(fitViewport({ minX: 0, minY: 0, maxX: 0, maxY: 0 }, screen), {
    x: 400, y: 300, scale: 4,
  });
  const wide = fitViewport({ minX: -40000, minY: -20000, maxX: 40000, maxY: 20000 }, screen);
  assert.deepEqual(wide, { x: 400, y: 300, scale: 0.1 });
  const narrow = fitViewport({ minX: 0, minY: 0, maxX: 100, maxY: 40 }, { width: 80, height: 120 });
  assert.deepEqual(narrow, { x: 20, y: 52, scale: 0.4 });
});

test('una board vuota, dati non validi o viewport non misurabile non spostano il canvas', () => {
  const empty = viewportBoardBounds({});
  const invalid = viewportBoardBounds({ bad: { type: 'frame', x: 0, y: Infinity, width: 10, height: 10 } });
  assert.equal(empty, null);
  assert.equal(invalid, null);
  assert.equal(fitViewport(empty, { width: 800, height: 600 }), null);
  assert.equal(fitViewport({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, { width: 0, height: 600 }), null);
});
