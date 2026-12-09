const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/game-rules');

test('the default address is the Ragnarok site', () => {
  assert.equal(R.DEFAULT_URL, 'https://play.roclassicidle.com.br/');
});

test('typed addresses become https pages, anything else is refused', () => {
  assert.equal(R.normalizeUrl('example.com'), 'https://example.com/');
  assert.equal(R.normalizeUrl('  example.com:8443/x?y=1  '), 'https://example.com:8443/x?y=1');
  assert.equal(R.normalizeUrl('https://play.roclassicidle.com.br'), 'https://play.roclassicidle.com.br/');
  assert.equal(R.normalizeUrl('http://example.com'), null);
  assert.equal(R.normalizeUrl('javascript:alert(1)'), null);
  assert.equal(R.normalizeUrl('file:///C:/Windows'), null);
  assert.equal(R.normalizeUrl('data:text/html,hi'), null);
  assert.equal(R.normalizeUrl('a b.com'), null);
  assert.equal(R.normalizeUrl(''), null);
  assert.equal(R.normalizeUrl(undefined), null);
  assert.equal(R.normalizeUrl('https://x.com/' + 'a'.repeat(R.MAX_URL)), null);
});

test('only https pages are allowed', () => {
  assert.equal(R.isAllowedUrl('https://accounts.google.com/x'), true);
  assert.equal(R.isAllowedUrl('http://play.roclassicidle.com.br/'), false);
  assert.equal(R.isAllowedUrl('file:///C:/Windows'), false);
  assert.equal(R.isAllowedUrl('javascript:alert(1)'), false);
  assert.equal(R.isAllowedUrl('not a url'), false);
  assert.equal(R.isAllowedUrl(undefined), false);
});

test('sameSite compares scheme, host and port only', () => {
  const home = 'https://play.roclassicidle.com.br/';
  assert.equal(R.sameSite('https://play.roclassicidle.com.br/jogo?x=1', home), true);
  assert.equal(R.sameSite('https://discord.com/invite/abc', home), false);
  assert.equal(R.sameSite('https://play.roclassicidle.com.br.evil.example/', home), false);
  assert.equal(R.sameSite('', home), false);
});

test('game preferences are locked down and keep running in the background', () => {
  assert.deepEqual(R.gamePreferences('persist:acc-12345678'), {
    partition: 'persist:acc-12345678', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
  });
});

test('load events map to panel status', () => {
  assert.equal(R.statusFromEvent('start'), 'loading');
  assert.equal(R.statusFromEvent('loaded'), 'ok');
  assert.equal(R.statusFromEvent('failed', -106), 'failed');
  assert.equal(R.statusFromEvent('failed', -3), null);
  assert.equal(R.statusFromEvent('crashed'), 'crashed');
});
