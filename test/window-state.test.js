const test = require('node:test');
const assert = require('node:assert/strict');
const { restoreBounds } = require('../src/window-state');

const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
const defaults = { width: 1400, height: 900 };

test('no saved bounds gives the default size', () => {
  assert.deepEqual(restoreBounds(null, displays, defaults), defaults);
});

test('saved bounds on a visible screen are kept', () => {
  const saved = { x: 100, y: 50, width: 1200, height: 800 };
  assert.deepEqual(restoreBounds(saved, displays, defaults), saved);
});

test('saved bounds on a disconnected monitor fall back to the default size', () => {
  assert.deepEqual(restoreBounds({ x: 3000, y: 100, width: 1200, height: 800 }, displays, defaults), defaults);
});

test('a window barely peeking onto the screen falls back to the default size', () => {
  assert.deepEqual(restoreBounds({ x: 1880, y: 100, width: 1200, height: 800 }, displays, defaults), defaults);
});
