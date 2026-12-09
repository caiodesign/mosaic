const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPluginHost } = require('../src/plugins/host');

// A stand-in for a game panel's webContents: only what the host uses.
function fakeContents() {
  const contents = new EventEmitter();
  const dbg = new EventEmitter();
  dbg.attachedCount = 0;
  dbg.commands = [];
  dbg.isAttached = () => dbg.attachedCount > 0;
  dbg.attach = () => {
    dbg.attachedCount++;
  };
  dbg.detach = () => {
    dbg.attachedCount--;
  };
  dbg.sendCommand = (method, params) => {
    dbg.commands.push([method, params]);
    return Promise.resolve({});
  };
  contents.debugger = dbg;
  contents.inputs = [];
  contents.sendInputEvent = (event) => contents.inputs.push(event);
  contents.isDestroyed = () => false;
  contents.navigate = (url) => contents.emit('did-navigate', {}, url);
  contents.frame = (direction, requestId, bytes, opcode = 2) =>
    dbg.emit('message', {}, direction === 'in' ? 'Network.webSocketFrameReceived' : 'Network.webSocketFrameSent', {
      requestId,
      response: { opcode, payloadData: Buffer.from(bytes).toString('base64') },
    });
  return contents;
}

// A plugin that records everything it is told.
function recorder(id, { site = 'https://game.example', websocket = false, enabledByDefault, broken = false } = {}) {
  const seen = { created: 0, disposed: 0, frames: [], closed: [], reloads: 0, actions: [], ctx: null };
  return {
    seen,
    plugin: {
      id,
      name: id,
      matches: (url) => url.startsWith(site),
      needs: { websocket },
      defaults: { speed: 1 },
      enabledByDefault,
      ui: { panel: true },
      create(ctx) {
        seen.created++;
        seen.ctx = ctx;
        return {
          onFrame: (socket, dir, bytes) => {
            if (broken) throw new Error('boom');
            seen.frames.push([socket, dir, [...bytes]]);
          },
          onSocketClosed: (socket) => seen.closed.push(socket),
          onPageReload: () => seen.reloads++,
          status: () => ({ frames: seen.frames.length }),
          action: (name) => seen.actions.push(name),
          dispose: () => seen.disposed++,
        };
      },
    },
  };
}

function setup(plugins, saved = {}) {
  const contents = fakeContents();
  let changes = 0;
  const logs = [];
  const host = createPluginHost({
    contents,
    plugins,
    options: (id) => saved[id],
    onChange: () => changes++,
    log: (msg) => logs.push(msg),
  });
  return { contents, host, logs, changes: () => changes };
}

test('a plugin starts only on pages it matches and stops when the panel leaves them', () => {
  const a = recorder('a');
  const { contents, host } = setup([a.plugin]);
  assert.equal(a.seen.created, 0);
  contents.navigate('https://game.example/play');
  assert.equal(a.seen.created, 1);
  assert.deepEqual(host.snapshot().map((p) => [p.id, p.running]), [['a', true]]);
  contents.navigate('https://elsewhere.example/');
  assert.equal(a.seen.disposed, 1);
  assert.deepEqual(host.snapshot(), []);
});

test('the debugger is attached only while a running plugin needs WebSocket traffic', () => {
  const ws = recorder('ws', { websocket: true });
  const { contents } = setup([ws.plugin]);
  contents.navigate('https://game.example/');
  assert.equal(contents.debugger.attachedCount, 1);
  assert.equal(contents.debugger.commands[0][0], 'Network.enable');
  contents.navigate('https://elsewhere.example/');
  assert.equal(contents.debugger.attachedCount, 0);
});

test('plugins without WebSocket needs never attach the debugger', () => {
  const a = recorder('a');
  const { contents } = setup([a.plugin]);
  contents.navigate('https://game.example/');
  assert.equal(contents.debugger.attachedCount, 0);
});

test('binary frames reach the plugin with their direction; text frames and closes are handled', () => {
  const ws = recorder('ws', { websocket: true });
  const { contents } = setup([ws.plugin]);
  contents.navigate('https://game.example/');
  contents.frame('in', 's1', [1, 2, 3]);
  contents.frame('out', 's1', [4]);
  contents.frame('in', 's1', [9], 1); // text frame: ignored
  contents.debugger.emit('message', {}, 'Network.webSocketClosed', { requestId: 's1' });
  assert.deepEqual(ws.seen.frames, [['s1', 'in', [1, 2, 3]], ['s1', 'out', [4]]]);
  assert.deepEqual(ws.seen.closed, ['s1']);
});

test('a reload tells running plugins, so they can drop half-read packets', () => {
  const a = recorder('a');
  const { contents } = setup([a.plugin]);
  contents.navigate('https://game.example/');
  contents.navigate('https://game.example/');
  assert.equal(a.seen.reloads, 1);
  assert.equal(a.seen.created, 1);
});

test('a plugin that throws does not stop the others', () => {
  const bad = recorder('bad', { websocket: true, broken: true });
  const good = recorder('good', { websocket: true });
  const { contents, logs } = setup([bad.plugin, good.plugin]);
  contents.navigate('https://game.example/');
  contents.frame('in', 's', [1]);
  assert.equal(good.seen.frames.length, 1);
  assert.ok(logs.some((l) => l.startsWith('bad: onFrame failed')));
});

test('saved choices switch plugins on or off and merge settings over defaults', () => {
  const off = recorder('off', { enabledByDefault: false });
  const on = recorder('on');
  const saved = {};
  const { contents, host } = setup([off.plugin, on.plugin], saved);
  contents.navigate('https://game.example/');
  assert.deepEqual(host.snapshot().map((p) => [p.id, p.enabled, p.running]), [['off', false, false], ['on', true, true]]);
  saved.off = { enabled: true };
  saved.on = { enabled: false };
  host.refresh();
  assert.deepEqual(host.snapshot().map((p) => [p.id, p.enabled, p.running]), [['off', true, true], ['on', false, false]]);
  assert.deepEqual(off.seen.ctx.settings(), { speed: 1 });
});

test('actions reach only the named running plugin', () => {
  const a = recorder('a');
  const { contents, host } = setup([a.plugin]);
  assert.equal(host.action('a', 'reset'), false);
  contents.navigate('https://game.example/');
  assert.equal(host.action('a', 'reset'), true);
  assert.equal(host.action('zzz', 'reset'), false);
  assert.deepEqual(a.seen.actions, ['reset']);
});

test('sendInput delivers to the page and dispose stops everything', () => {
  const a = recorder('a', { websocket: true });
  const { contents, host } = setup([a.plugin]);
  contents.navigate('https://game.example/');
  assert.equal(a.seen.ctx.sendInput({ type: 'mouseMove', x: 1, y: 1 }), true);
  assert.equal(contents.inputs.length, 1);
  host.dispose();
  assert.equal(a.seen.disposed, 1);
  assert.equal(contents.debugger.attachedCount, 0);
  assert.equal(a.seen.ctx.sendInput({ type: 'mouseMove', x: 1, y: 1 }), false);
  assert.equal(contents.listenerCount('did-navigate'), 0);
});

test('tick reaches running plugins', () => {
  let ticks = 0;
  const plugin = { id: 't', name: 't', matches: () => true, create: () => ({ tick: () => ticks++ }) };
  const { contents, host } = setup([plugin]);
  host.tick();
  assert.equal(ticks, 0);
  contents.navigate('https://any.example/');
  host.tick();
  assert.equal(ticks, 1);
});

test('clickElement runs in the page only for plugins that ask for page access', async () => {
  let ctxPage;
  let ctxPlain;
  const page = { id: 'p', name: 'p', matches: () => true, needs: { page: true }, create: (ctx) => ((ctxPage = ctx), {}) };
  const plain = { id: 'q', name: 'q', matches: () => true, create: (ctx) => ((ctxPlain = ctx), {}) };
  const { contents } = setup([page, plain]);
  contents.debugger.sendCommand = (method, params) => {
    contents.debugger.commands.push([method, params]);
    return Promise.resolve({ result: { value: method === 'Runtime.evaluate' ? 'clicked' : undefined } });
  };
  contents.navigate('https://any.example/');
  assert.equal(contents.debugger.attachedCount, 1);
  assert.equal(contents.debugger.commands.some(([m]) => m === 'Network.enable'), false); // no traffic wanted
  assert.equal(await ctxPage.clickElement('button.x'), 'clicked');
  const [, params] = contents.debugger.commands.find(([m]) => m === 'Runtime.evaluate');
  assert.ok(params.expression.includes('"button.x"'));
  assert.equal(await ctxPlain.clickElement('button.x'), 'failed');
});

test('clickElement reports failed when the page call throws or answers oddly', async () => {
  let ctx;
  const page = { id: 'p', name: 'p', matches: () => true, needs: { page: true }, create: (c) => ((ctx = c), {}) };
  const { contents } = setup([page]);
  contents.navigate('https://any.example/');
  contents.debugger.sendCommand = () => Promise.reject(new Error('gone'));
  assert.equal(await ctx.clickElement('b'), 'failed');
  contents.debugger.sendCommand = () => Promise.resolve({ result: { value: 'weird' } });
  assert.equal(await ctx.clickElement('b'), 'failed');
});

test('the bar switch is a per-account active flag the plugin reads; it does not stop the plugin', () => {
  let ctx;
  const plugin = { id: 'sw', name: 'sw', matches: () => true, ui: { toggle: 'Sw' }, create: (c) => ((ctx = c), {}) };
  const saved = {};
  const { contents, host } = setup([plugin], saved);
  contents.navigate('https://any.example/');
  assert.equal(ctx.active(), false);
  assert.deepEqual(host.snapshot().map((p) => [p.running, p.active]), [[true, false]]);
  saved.sw = { active: true };
  assert.equal(ctx.active(), true);
  assert.deepEqual(host.snapshot().map((p) => [p.running, p.active]), [[true, true]]);
});

test('checkElement asks the page without clicking', async () => {
  let ctx;
  const page = { id: 'p', name: 'p', matches: () => true, needs: { page: true }, create: (c) => ((ctx = c), {}) };
  const { contents } = setup([page]);
  contents.navigate('https://any.example/');
  let expression = '';
  contents.debugger.sendCommand = (method, params) => {
    expression = params.expression;
    return Promise.resolve({ result: { value: 'present' } });
  };
  assert.equal(await ctx.checkElement('.w.is-open'), 'present');
  assert.ok(expression.includes('const action = "check"'));
  contents.debugger.sendCommand = () => Promise.resolve({ result: { value: 'clicked' } });
  assert.equal(await ctx.checkElement('.w'), 'failed', 'a check never reports a click');
});

test('typeInto sends the text as data, never as code', async () => {
  let ctx;
  const page = { id: 'p', name: 'p', matches: () => true, needs: { page: true }, create: (c) => ((ctx = c), {}) };
  const { contents } = setup([page]);
  contents.navigate('https://any.example/');
  let expression = '';
  contents.debugger.sendCommand = (method, params) => {
    expression = params.expression;
    return Promise.resolve({ result: { value: 'typed' } });
  };
  assert.equal(await ctx.typeInto('.hm-search', 'prt_fild08"`); alert(1); //'), 'typed');
  assert.ok(expression.includes(JSON.stringify('prt_fild08"`); alert(1); //')));
  assert.equal(await ctx.typeInto('.hm-search', 42), 'failed');
});
