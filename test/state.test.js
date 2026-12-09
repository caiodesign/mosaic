const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../src/state');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mosaic-')), 'state.json');

test('missing file gives the default state', () => {
  assert.deepEqual(S.loadState(tmpFile()), S.defaultState());
});

test('corrupted file gives the default state and is kept as .bad', () => {
  const f = tmpFile();
  fs.writeFileSync(f, '{not json');
  assert.deepEqual(S.loadState(f), S.defaultState());
  assert.ok(fs.existsSync(f + '.bad'));
});

test('JSON without an accounts list is treated as corrupted', () => {
  const f = tmpFile();
  fs.writeFileSync(f, '{"version":1}');
  assert.deepEqual(S.loadState(f), S.defaultState());
  assert.ok(fs.existsSync(f + '.bad'));
});

test('save then load round-trips', () => {
  const f = tmpFile();
  const { state } = S.addAccount(S.defaultState());
  S.saveState(f, state);
  assert.deepEqual(S.loadState(f), state);
});

test('addAccount creates an isolated account and stops at 4', () => {
  let state = S.defaultState();
  for (let i = 1; i <= 4; i++) {
    const r = S.addAccount(state);
    assert.match(r.account.id, /^acc-[0-9a-f]{8}$/);
    assert.equal(r.account.partition, 'persist:' + r.account.id);
    assert.equal(r.account.label, 'Window ' + i);
    state = r.state;
  }
  const full = S.addAccount(state);
  assert.equal(full.account, null);
  assert.equal(full.state.accounts.length, 4);
});

test('addAccount does not change the state it was given', () => {
  const state = S.defaultState();
  S.addAccount(state);
  assert.equal(state.accounts.length, 0);
});

test('renameAccount trims, rejects blank and cuts at 30 characters', () => {
  const { state, account } = S.addAccount(S.defaultState());
  assert.equal(S.renameAccount(state, account.id, '   ').ok, false);
  assert.equal(S.renameAccount(state, account.id, '  Google  ').state.accounts[0].label, 'Google');
  assert.equal(S.renameAccount(state, account.id, 'x'.repeat(50)).state.accounts[0].label.length, 30);
  assert.equal(S.renameAccount(state, account.id, '<b>hi</b>').state.accounts[0].label, '<b>hi</b>');
  assert.equal(S.renameAccount(state, 'acc-00000000', 'x').ok, false);
});

test('removing the enlarged account clears enlargedId', () => {
  const { state, account } = S.addAccount(S.defaultState());
  const r = S.removeAccount({ ...state, enlargedId: account.id }, account.id);
  assert.equal(r.removed.id, account.id);
  assert.equal(r.state.enlargedId, null);
  assert.equal(r.state.accounts.length, 0);
});

test('removing an unknown account removes nothing', () => {
  const { state } = S.addAccount(S.defaultState());
  const r = S.removeAccount(state, 'acc-00000000');
  assert.equal(r.removed, null);
  assert.equal(r.state.accounts.length, 1);
});

test('plugin options are saved per account and keep only known boolean keys', () => {
  const a = S.addAccount(S.defaultState());
  const b = S.addAccount(a.state);
  let { state, ok } = S.setPluginOptions(b.state, a.account.id, 'ro-dps', { open: true, enabled: 'yes', evil: true });
  assert.equal(ok, true);
  assert.deepEqual(S.pluginOptions(state, a.account.id, 'ro-dps'), { open: true });
  assert.deepEqual(S.pluginOptions(state, b.account.id, 'ro-dps'), {});
  ({ state } = S.setPluginOptions(state, a.account.id, 'ro-dps', { enabled: false }));
  assert.deepEqual(S.pluginOptions(state, a.account.id, 'ro-dps'), { open: true, enabled: false });
  assert.equal(S.setPluginOptions(state, 'nope', 'ro-dps', { open: true }).ok, false);
  assert.equal(S.setPluginOptions(state, a.account.id, 'ro-dps', {}).ok, false);
});

test('a new window opens the default site, then the site of the last window added', () => {
  const first = S.addAccount(S.defaultState());
  assert.equal(first.account.url, 'https://play.roclassicidle.com.br/');
  const changed = S.setAccountUrl(first.state, first.account.id, 'example.com/app');
  const second = S.addAccount(changed.state);
  assert.equal(second.account.url, 'https://example.com/app');
});

test('setAccountUrl saves a cleaned https address and refuses the rest', () => {
  const { state, account } = S.addAccount(S.defaultState());
  const ok = S.setAccountUrl(state, account.id, ' example.com ');
  assert.equal(ok.ok, true);
  assert.equal(ok.url, 'https://example.com/');
  assert.equal(ok.state.accounts[0].url, 'https://example.com/');
  assert.equal(state.accounts[0].url, 'https://play.roclassicidle.com.br/');
  assert.equal(S.setAccountUrl(state, account.id, 'http://example.com').ok, false);
  assert.equal(S.setAccountUrl(state, 'acc-missing', 'example.com').ok, false);
});

test('windows saved without an address (or with a bad one) load with the default site', () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify({
    version: 1,
    enlargedId: null,
    window: null,
    accounts: [
      { id: 'acc-00000001', label: 'Old', partition: 'persist:acc-00000001' },
      { id: 'acc-00000002', label: 'Bad', partition: 'persist:acc-00000002', url: 'javascript:alert(1)' },
      { id: 'acc-00000003', label: 'Mine', partition: 'persist:acc-00000003', url: 'https://example.com/' },
    ],
  }));
  const urls = S.loadState(f).accounts.map((a) => a.url);
  assert.deepEqual(urls, ['https://play.roclassicidle.com.br/', 'https://play.roclassicidle.com.br/', 'https://example.com/']);
});

test('plugins can be switched on and off app-wide, saved across sessions', () => {
  const f = tmpFile();
  const start = S.defaultState();
  assert.equal(S.pluginEnabled(start, 'ro-dps'), undefined);
  const off = S.setPluginEnabled(start, 'ro-dps', false);
  assert.equal(off.ok, true);
  assert.equal(S.pluginEnabled(off.state, 'ro-dps'), false);
  assert.equal(S.pluginEnabled(start, 'ro-dps'), undefined);
  assert.equal(S.setPluginEnabled(start, 'ro-dps', 'no').ok, false);
  assert.equal(S.setPluginEnabled(start, '', true).ok, false);
  S.saveState(f, off.state);
  assert.equal(S.pluginEnabled(S.loadState(f), 'ro-dps'), false);
});

test('a state file from before app-wide plugin switches loads with none set', () => {
  const f = tmpFile();
  fs.writeFileSync(f, JSON.stringify({ version: 1, accounts: [], enlargedId: null, window: null, plugins: [1, 2] }));
  assert.deepEqual(S.loadState(f).plugins, {});
});
