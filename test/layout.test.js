const test = require('node:test');
const assert = require('node:assert/strict');
const { computeLayout } = require('../src/layout');

test('no accounts gives no panels', () => {
  assert.deepEqual(computeLayout({ width: 1400, height: 900, ids: [], enlargedId: null }), { panels: [], hidden: [], empty: [] });
});

test('one account fills the area under the top bar', () => {
  const { panels } = computeLayout({ width: 1400, height: 900, ids: ['a'], enlargedId: null });
  assert.deepEqual(panels, [{ id: 'a', bar: { x: 0, y: 36, width: 1400, height: 26 }, game: { x: 0, y: 62, width: 1400, height: 838 } }]);
});

test('two accounts sit side by side with a 2px gap', () => {
  const { panels } = computeLayout({ width: 1400, height: 900, ids: ['a', 'b'], enlargedId: null });
  assert.deepEqual(panels[0].game, { x: 0, y: 62, width: 699, height: 838 });
  assert.deepEqual(panels[1].bar, { x: 701, y: 36, width: 699, height: 26 });
});

test('four accounts form a 2x2 grid', () => {
  const { panels } = computeLayout({ width: 1400, height: 900, ids: ['a', 'b', 'c', 'd'], enlargedId: null });
  assert.deepEqual(panels.map((p) => p.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(panels[2].bar, { x: 0, y: 469, width: 699, height: 26 });
  assert.deepEqual(panels[3].game, { x: 701, y: 495, width: 699, height: 405 });
});

test('three accounts leave the bottom-right slot empty', () => {
  const { panels, empty } = computeLayout({ width: 1400, height: 900, ids: ['a', 'b', 'c'], enlargedId: null });
  assert.equal(panels.length, 3);
  assert.deepEqual(empty, [{ x: 701, y: 469, width: 699, height: 431 }]);
});

test('an enlarged account fills the area and the rest are hidden', () => {
  const { panels, hidden } = computeLayout({ width: 1400, height: 900, ids: ['a', 'b', 'c', 'd'], enlargedId: 'b' });
  assert.deepEqual(panels, [{ id: 'b', bar: { x: 0, y: 36, width: 1400, height: 26 }, game: { x: 0, y: 62, width: 1400, height: 838 } }]);
  assert.deepEqual(hidden, ['a', 'c', 'd']);
});

test('an enlargedId that is not in ids is ignored', () => {
  assert.equal(computeLayout({ width: 1400, height: 900, ids: ['a', 'b'], enlargedId: 'zzz' }).panels.length, 2);
});

test('sizes never go negative in a tiny window', () => {
  const { panels } = computeLayout({ width: 10, height: 40, ids: ['a', 'b', 'c', 'd'], enlargedId: null });
  for (const p of panels) for (const r of [p.bar, p.game]) assert.ok(r.width >= 0 && r.height >= 0);
});

test('an open side panel takes a strip on the right of its own panel only', () => {
  const { panels } = computeLayout({ width: 1400, height: 900, ids: ['a', 'b'], enlargedId: null, sideIds: ['b'] });
  assert.equal(panels[0].side, undefined);
  assert.deepEqual(panels[0].game, { x: 0, y: 62, width: 699, height: 838 });
  assert.deepEqual(panels[1].game, { x: 701, y: 62, width: 437, height: 838 });
  assert.deepEqual(panels[1].side, { x: 1140, y: 62, width: 260, height: 838 });
});

test('a side panel never takes more than half of a narrow panel', () => {
  const { panels } = computeLayout({ width: 300, height: 400, ids: ['a'], enlargedId: null, sideIds: ['a'] });
  assert.equal(panels[0].side.width, 150);
  assert.equal(panels[0].game.width, 148);
});
