const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/game-rules');

test('the game address is the Ragnarok site', () => {
  assert.equal(R.GAME_URL, 'https://play.roclassicidle.com.br/');
});

test('only https pages are allowed', () => {
  assert.equal(R.isAllowedUrl('https://accounts.google.com/x'), true);
  assert.equal(R.isAllowedUrl('http://play.roclassicidle.com.br/'), false);
  assert.equal(R.isAllowedUrl('file:///C:/Windows'), false);
  assert.equal(R.isAllowedUrl('javascript:alert(1)'), false);
  assert.equal(R.isAllowedUrl('not a url'), false);
  assert.equal(R.isAllowedUrl(undefined), false);
});

test('only pages on the game site count as the game', () => {
  assert.equal(R.isGameUrl('https://play.roclassicidle.com.br/'), true);
  assert.equal(R.isGameUrl('https://play.roclassicidle.com.br/jogo?x=1'), true);
  assert.equal(R.isGameUrl('https://discord.com/invite/abc'), false);
  assert.equal(R.isGameUrl('https://play.roclassicidle.com.br.evil.example/'), false);
  assert.equal(R.isGameUrl(''), false);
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
