const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { importLogins } = require('../src/import-logins');
const { loadState } = require('../src/state');

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ro-import-'));
  const source = path.join(root, 'src');
  const target = path.join(root, 'dst');
  fs.mkdirSync(path.join(source, 'Partitions', 'test-google'), { recursive: true });
  fs.writeFileSync(path.join(source, 'Partitions', 'test-google', 'Cookies'), 'g');
  return { source, target };
}

const sources = [
  { partitionDir: 'test-google', label: 'Google' },
  { partitionDir: 'test-discord', label: 'Discord' },
];

test('copies existing test sessions into new accounts', () => {
  const { source, target } = setup();
  assert.deepEqual(importLogins({ sourceUserData: source, targetUserData: target, sources }).imported, ['Google']);
  const state = loadState(path.join(target, 'state.json'));
  assert.equal(state.accounts.length, 1);
  assert.equal(state.accounts[0].label, 'Google');
  assert.equal(fs.readFileSync(path.join(target, 'Partitions', state.accounts[0].id, 'Cookies'), 'utf8'), 'g');
});

test('refuses to overwrite an app that already has accounts', () => {
  const { source, target } = setup();
  importLogins({ sourceUserData: source, targetUserData: target, sources });
  assert.throws(() => importLogins({ sourceUserData: source, targetUserData: target, sources }), /already has accounts/);
});
