const test = require('node:test');
const assert = require('node:assert/strict');
const plugin = require('../src/plugins/ro-anti-idle');

// ---- synthetic packets (layouts checked against the game client's readers) ----

const ME = 77;
const ME_GID = 5;
const LEADER = 501;
const LEADER_GID = 9501;
const OTHER = 502;
const MOB = 110001;
const SELECTOR = 'button.ph-ir-ao-lider';

const pkt = (id, size, fill) => {
  const b = Buffer.alloc(size);
  b.writeUInt16LE(id, 0);
  if (fill) fill(b);
  return b;
};
const withLength = (b) => (b.writeUInt16LE(b.length, 2), b);
const json = (id, value) => withLength(Buffer.concat([pkt(id, 4), Buffer.from(JSON.stringify(value), 'utf8')]));

// Login on the character server: CH_ENTER, 4 raw bytes, character list (0xb72), zone server (0xac5).
const chEnter = (aid) => pkt(0x65, 17, (b) => b.writeUInt32LE(aid, 2));
const charList = (gid, name) => withLength(pkt(0xb72, 179, (b) => (b.writeUInt32LE(gid, 4), b.write(name, 112, 'latin1'))));
const zoneServer = (gid, map) => pkt(0xac5, 156, (b) => (b.writeUInt32LE(gid, 2), b.write(map + '.gat', 6, 'latin1')));
const mapMove = (map) => pkt(0x91, 22, (b) => b.write(map + '.gat', 2, 'latin1'));

// ZC_GROUP_LIST3 (0xae5) entry: AID, GID, name[24], map[16], role (0 = leader), state (0 = online), class, level
const entry = (aid, gid, name, map, { leader = false, online = true } = {}) => {
  const b = Buffer.alloc(54);
  b.writeUInt32LE(aid, 0);
  b.writeUInt32LE(gid, 4);
  b.write(name, 8, 'latin1');
  b.write(map + '.gat', 32, 'latin1');
  b[48] = leader ? 0 : 1;
  b[49] = online ? 0 : 1;
  return b;
};
const partyList = (entries) => withLength(Buffer.concat([pkt(0xae5, 28, (b) => b.write('Os Idlers', 4, 'latin1')), ...entries]));
// ZC_ADD_MEMBER_TO_GROUP4 (0xae4): AID, GID, role u32 @10, class, level, x, y, state @22, partyName, name @47, map @71
const memberUpdate = (aid, gid, name, map, { leader = false, online = true } = {}) =>
  pkt(0xae4, 89, (b) => {
    b.writeUInt32LE(aid, 2);
    b.writeUInt32LE(gid, 6);
    b.writeUInt32LE(leader ? 0 : 1, 10);
    b[22] = online ? 0 : 1;
    b.write('Os Idlers', 23, 'latin1');
    b.write(name, 47, 'latin1');
    b.write(map + '.gat', 71, 'latin1');
  });
// ZC_CHANGE_GROUP_MASTER (0x7fc): old leader AID @2, new leader AID @6
const leaderChange = (from, to) => pkt(0x7fc, 10, (b) => (b.writeUInt32LE(from, 2), b.writeUInt32LE(to, 6)));

// Packed positions as the client reads them (readPos2 / writePos).
const pos2 = (x0, y0, x1, y1) => Buffer.from([x0 >> 2, ((x0 & 3) << 6) | (y0 >> 4), ((y0 & 15) << 4) | (x1 >> 6), ((x1 & 63) << 2) | (y1 >> 8), y1 & 255, 0x88]);
const pos = (x, y) => Buffer.from([x >> 2, ((x & 3) << 6) | (y >> 4), (y & 15) << 4]);
// ZC_NOTIFY_PLAYERMOVE (0x87): moveStartTime u32 @2, pos2 @6 — only ever about our own character
const playerMove = () => pkt(0x87, 12, (b) => (b.writeUInt32LE(123456, 2), pos2(150, 180, 155, 182).copy(b, 6)));
// ZC_NOTIFY_MOVE (0x86): GID @2, pos2 @6, moveStartTime @12
const entityMove = (gid) => pkt(0x86, 16, (b) => (b.writeUInt32LE(gid, 2), pos2(10, 10, 12, 12).copy(b, 6)));
// ZC_STOPMOVE (0x88): AID @2, x @6, y @8
const stopMove = (aid) => pkt(0x88, 10, (b) => (b.writeUInt32LE(aid, 2), b.writeInt16LE(150, 6), b.writeInt16LE(180, 8)));
// CZ_REQUEST_MOVE2 (0x35f, sent): pos @2
const requestMove = () => pkt(0x35f, 5, (b) => pos(151, 181).copy(b, 2));
// ZC_NOTIFY_ACT3 (0x8c8): src, target, ..., damage i32 @22, count @27, action @29
const act3 = (src, dmg, action = 0) => pkt(0x8c8, 34, (b) => (b.writeUInt32LE(src, 2), b.writeUInt32LE(MOB, 6), b.writeInt32LE(dmg, 22), (b[29] = action)));
// ZC_NOTIFY_SKILL2 (0x1de): skid, src, target, ..., damage i32 @24 (buffs/heals carry 0 or less)
const skill2 = (src, dmg) => pkt(0x1de, 33, (b) => (b.writeUInt16LE(34, 2), b.writeUInt32LE(src, 4), b.writeUInt32LE(src, 8), b.writeInt32LE(dmg, 24)));
// ZC_RAGIDLE_SONO (4037) / CZ_RAGIDLE_SONO_ACAO (4036) / ZC_RAGIDLE_BOT (4017): JSON after a 4-byte header
const asleep = (cidade = true) => json(4037, { dormindo: true, restanteMs: 3600000, dormidoMs: 0, cidade, taxaExpBasePorMs: 0.01 });
const awake = () => json(4037, { expBase: 100, expClasse: 50, tempoDormidoMs: 60000, cidade: true });
const chooseSleep = () => json(4036, { acao: 'iniciar' });
const bot = (mapa, ehCidade, personagemId = ME_GID) => json(4017, { v: 1, tipo: 'status', personagemId, statusRevision: 1, contexto: { mapa, ehCidade } });

// ---- a plugin instance with a controlled clock and a fake button ----

const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup({ idleMinutes = 2, result = 'clicked', active = true } = {}) {
  const h = { clock: 1_000_000, clicks: [], logs: [], changed: 0, result, settings: { idleMinutes }, pending: [], active };
  const ctx = {
    now: () => h.clock,
    settings: () => h.settings,
    active: () => h.active,
    changed: () => h.changed++,
    log: (msg) => h.logs.push(msg),
    clickElement: (selector) => {
      h.clicks.push(selector);
      if (h.result === 'hang') return new Promise((resolve) => h.pending.push(resolve));
      return Promise.resolve(h.result);
    },
  };
  h.ai = plugin.create(ctx);
  h.recv = (buf, socket = 'map') => h.ai.onFrame(socket, 'in', Uint8Array.from(buf));
  h.send = (buf, socket = 'map') => h.ai.onFrame(socket, 'out', Uint8Array.from(buf));
  h.status = () => h.ai.status();
  // Lets `sec` seconds pass, one host tick per second.
  h.run = async (sec) => {
    for (let i = 0; i < sec; i++) {
      h.clock += 1000;
      h.ai.tick();
      await flush();
    }
  };
  h.login = (map = 'prontera') => {
    h.send(chEnter(ME), 'char');
    h.recv(Buffer.concat([Buffer.alloc(4), charList(ME_GID, 'chics'), zoneServer(ME_GID, map)]), 'char');
  };
  // In `map`, in a party whose leader is online on `leaderMap`.
  h.party = (leaderMap = 'gl_dun01', opts = {}) =>
    h.recv(partyList([entry(ME, ME_GID, 'chics', h.map ?? 'prontera'), entry(LEADER, LEADER_GID, 'Chefe', leaderMap, { leader: true, ...opts })]));
  return h;
}

// Logged in on prontera, the leader online in gl_dun01.
function ready(opts) {
  const h = setup(opts);
  h.login('prontera');
  h.party('gl_dun01');
  return h;
}

// ---- plugin shape ----

test('the plugin declares what the host needs', () => {
  assert.equal(plugin.id, 'ro-anti-idle');
  assert.equal(plugin.name, 'Anti-idle');
  assert.deepEqual(plugin.needs, { websocket: true, page: true });
  assert.equal(plugin.enabledByDefault, undefined, 'always watches; the bar switch decides whether it acts');
  assert.deepEqual(plugin.ui, { toggle: 'Anti-idle' });
  assert.deepEqual({ ...plugin.defaults }, { idleMinutes: 2 });
  assert.equal(plugin.matches('https://play.roclassicidle.com.br/'), true);
  assert.equal(plugin.matches('https://example.com/'), false);
});

test('before the login it only watches', async () => {
  const h = setup();
  await h.run(600);
  assert.deepEqual(h.clicks, []);
  assert.deepEqual(h.status(), { state: 'watching', note: 'Waiting to see which map we are on', inTown: false, idleSec: 0, lastAction: null });
});

// ---- the bar switch ----

test('switched off, it keeps watching but never clicks', async () => {
  const h = ready({ active: false });
  await h.run(600);
  assert.deepEqual(h.clicks, []);
  assert.equal(h.status().state, 'off');
  h.ai.action('test');
  await flush();
  assert.deepEqual(h.clicks, []);
});

test('switched on mid-session, it already knows the party and map', async () => {
  const h = ready({ active: false });
  await h.run(300);
  h.active = true;
  await h.run(1);
  assert.deepEqual(h.clicks, [SELECTOR]);
});

// ---- the idle timer ----

test('clicks the teleport button after 2 minutes still in a town', async () => {
  const h = ready();
  await h.run(100);
  let st = h.status();
  assert.equal(st.state, 'watching');
  assert.equal(st.inTown, true);
  assert.equal(st.idleSec, 100);
  assert.equal(st.note, 'In prontera, still 20s');
  await h.run(19);
  assert.deepEqual(h.clicks, []);
  await h.run(1);
  assert.deepEqual(h.clicks, [SELECTOR]);
  st = h.status();
  assert.deepEqual(st.lastAction, { at: h.clock, trigger: 'idle', result: 'clicked' });
  assert.equal(st.state, 'waiting');
  assert.deepEqual(JSON.parse(JSON.stringify(st)), st, 'plain JSON data');
});

test('stays quiet while our character moves', async () => {
  const h = ready();
  for (let i = 0; i < 10; i++) {
    await h.run(60);
    h.recv(playerMove());
  }
  assert.deepEqual(h.clicks, []);
  assert.equal(h.status().note, 'In prontera, still 2m');
});

test('every kind of activity resets the timer', async () => {
  const h = ready();
  const signals = [
    () => h.recv(playerMove()),
    () => h.send(requestMove()),
    () => h.recv(stopMove(ME)),
    () => h.recv(entityMove(ME)),
    () => h.recv(act3(ME, 100)),
    () => h.recv(act3(ME_GID, 0, 0)), // a miss is still an attack
    () => h.recv(skill2(ME, -30000)), // a buff on ourselves
    () => h.recv(mapMove('prontera')), // a warp inside the same map
  ];
  for (const signal of signals) {
    await h.run(100);
    signal();
    assert.equal(h.status().idleSec, 0);
  }
  await h.run(119);
  assert.deepEqual(h.clicks, []);
  await h.run(1);
  assert.equal(h.clicks.length, 1);
});

test('others moving, sitting or picking things up is not our activity', async () => {
  const h = ready();
  await h.run(60);
  h.recv(entityMove(OTHER));
  h.recv(stopMove(LEADER));
  h.recv(act3(OTHER, 100));
  h.recv(act3(ME, 0, 2)); // sit
  h.recv(act3(ME, 0, 1)); // pick up
  await h.run(60);
  assert.equal(h.clicks.length, 1);
});

test('the idleMinutes setting is read on every tick', async () => {
  const h = ready({ idleMinutes: 5 });
  await h.run(180);
  assert.deepEqual(h.clicks, []);
  assert.equal(h.status().note, 'In prontera, still 2m');
  h.settings = { idleMinutes: 3 };
  await h.run(1);
  assert.equal(h.clicks.length, 1);
});

// ---- where and whom ----

test('never in a field or dungeon map', async () => {
  const h = setup();
  h.login('gl_dun01');
  h.party('prontera');
  await h.run(600);
  assert.deepEqual(h.clicks, []);
  const st = h.status();
  assert.equal(st.inTown, false);
  assert.equal(st.state, 'watching');
  assert.equal(st.note, 'In gl_dun01, not a town');
});

test('not without a party leader elsewhere', async (t) => {
  const cases = {
    'no party': (h) => {},
    'we are the leader': (h) => h.recv(partyList([entry(ME, ME_GID, 'chics', 'prontera', { leader: true }), entry(OTHER, 1, 'Arrow', 'gl_dun01')])),
    'leader offline': (h) => h.party('gl_dun01', { online: false }),
    'leader on our map': (h) => h.party('prontera'),
  };
  const notes = {
    'no party': 'No party leader to teleport to',
    'we are the leader': 'You lead the party: nobody to teleport to',
    'leader offline': 'The party leader is offline',
    'leader on our map': 'The party leader is on this map',
  };
  for (const [name, arrange] of Object.entries(cases)) {
    await t.test(name, async () => {
      const h = setup();
      h.login('prontera');
      arrange(h);
      await h.run(600);
      assert.deepEqual(h.clicks, []);
      assert.equal(h.status().state, 'no-leader');
      assert.equal(h.status().note, notes[name]);
      h.ai.action('test');
      await flush();
      assert.deepEqual(h.clicks, [], 'the manual test needs a leader elsewhere too');
      assert.equal(h.logs.length, 1);
    });
  }
});

test('the leader moving away or a new leader makes it fire', async () => {
  const h = setup();
  h.login('prontera');
  h.party('prontera');
  await h.run(300);
  assert.deepEqual(h.clicks, []);
  h.recv(memberUpdate(LEADER, LEADER_GID, 'Chefe', 'gef_fild01', { leader: true }));
  await h.run(1);
  assert.equal(h.clicks.length, 1);

  const k = setup();
  k.login('prontera');
  k.recv(partyList([entry(ME, ME_GID, 'chics', 'prontera', { leader: true }), entry(OTHER, 1, 'Arrow', 'gl_dun01')]));
  await k.run(300);
  assert.deepEqual(k.clicks, []);
  k.recv(leaderChange(ME, OTHER));
  await k.run(1);
  assert.equal(k.clicks.length, 1);
});

test('the server says which maps are towns', async () => {
  const h = setup();
  h.login('prontera');
  h.recv(bot('prontera', false));
  h.party('gl_dun01');
  await h.run(300);
  assert.deepEqual(h.clicks, [], 'server: not a town');
  assert.equal(h.status().inTown, false);

  const k = setup();
  k.login('ra_temple');
  k.recv(bot('ra_temple.gat', true));
  k.recv(bot('gl_dun01', true, 999)); // another character's report: ignored
  k.party('gl_dun01');
  await k.run(120);
  assert.equal(k.clicks.length, 1);
});

// ---- pacing ----

test('waits 30 s after an attempt, longer while attempts change nothing', async () => {
  const h = ready();
  await h.run(120);
  assert.equal(h.clicks.length, 1);
  await h.run(29);
  assert.equal(h.clicks.length, 1);
  assert.equal(h.status().state, 'waiting');
  assert.equal(h.status().note, 'Teleported to the leader 29 s ago, retrying in 1s');
  await h.run(1);
  assert.equal(h.clicks.length, 2, 'still in town 30 s later: tries again');
  await h.run(59);
  assert.equal(h.clicks.length, 2);
  await h.run(1);
  assert.equal(h.clicks.length, 3, 'then after 60 s');
});

test('a successful teleport (map change) resets the timer', async () => {
  const h = ready();
  await h.run(120);
  h.recv(mapMove('gl_dun01'));
  await h.run(180);
  const st = h.status();
  assert.equal(st.state, 'watching');
  assert.equal(st.note, 'Teleported to the leader 3 min ago');
  assert.equal(st.inTown, false);
  // Back in town later: the normal 2 minutes again, then 30 s.
  h.recv(mapMove('prontera'));
  h.party('gl_dun01');
  await h.run(120);
  assert.equal(h.clicks.length, 2);
  await h.run(30);
  assert.equal(h.clicks.length, 3);
});

test('only one click in flight', async () => {
  const h = ready({ result: 'hang' });
  await h.run(120);
  assert.equal(h.clicks.length, 1);
  await h.run(300);
  assert.equal(h.clicks.length, 1);
  assert.equal(h.status().state, 'teleporting');
  h.ai.action('test');
  assert.equal(h.clicks.length, 1);
  h.result = 'clicked';
  h.pending[0]('clicked');
  await flush();
  assert.equal(h.status().state, 'waiting');
  await h.run(30);
  assert.equal(h.clicks.length, 2);
});

test('a missing or disabled button is logged once per streak and backs off', async () => {
  const h = ready({ result: 'missing' });
  await h.run(120);
  assert.equal(h.clicks.length, 1);
  assert.equal(h.status().note, 'Teleport button not found, retrying in 30s');
  await h.run(30 + 60 + 120);
  assert.equal(h.clicks.length, 4);
  assert.equal(h.logs.length, 1);
  assert.ok(!/chics|Chefe|Idlers/.test(h.logs[0]), 'no names');
  // Moving ends the streak: the next failure is logged again.
  h.recv(playerMove());
  h.result = 'disabled';
  await h.run(120);
  assert.equal(h.clicks.length, 5);
  assert.equal(h.logs.length, 2);
  assert.match(h.logs[1], /disabled/);
});

test('a rejected or odd click result counts as failed', async () => {
  const h = ready();
  h.result = 'weird';
  await h.run(120);
  assert.equal(h.status().lastAction.result, 'failed');
});

// ---- sleep ----

test('falling asleep in town triggers one attempt', async () => {
  const h = ready({ result: 'disabled' });
  await h.run(10);
  h.recv(asleep(true));
  await h.run(1);
  assert.equal(h.clicks.length, 1);
  assert.deepEqual(h.status().lastAction, { at: h.clock, trigger: 'sleep', result: 'disabled' });
  await h.run(1800);
  assert.equal(h.clicks.length, 1, 'once per sleep');
  h.recv(awake());
  h.recv(mapMove('prontera'));
  await h.run(120);
  assert.equal(h.clicks.length, 2, 'awake again: the timer runs as usual');
});

test('the sleep flag also marks an unlisted map as a town', async () => {
  const h = setup();
  h.login('ra_temple');
  h.party('gl_dun01');
  assert.equal(h.status().inTown, false);
  h.recv(asleep(true));
  await h.run(1);
  assert.equal(h.clicks.length, 1);
  assert.equal(h.status().inTown, true);
});

test('sleeping outside a town, or by choice, does not teleport', async () => {
  const h = setup();
  h.login('gl_dun01');
  h.party('gef_fild01');
  h.recv(asleep(false));
  await h.run(60);
  assert.deepEqual(h.clicks, []);

  const k = ready();
  await k.run(10);
  k.send(chooseSleep());
  k.recv(asleep(true));
  await k.run(600);
  assert.deepEqual(k.clicks, []);
});

// ---- manual test, dispose, isolation, robustness ----

test("action('test') clicks now, whatever the timer", async () => {
  const h = ready();
  h.ai.action('test');
  await flush();
  assert.deepEqual(h.clicks, [SELECTOR]);
  assert.equal(h.status().lastAction.trigger, 'test');
  h.ai.action('nope');
  await flush();
  assert.equal(h.clicks.length, 1);
});

test('dispose stops everything, even a click in flight', async () => {
  const h = ready({ result: 'hang' });
  await h.run(120);
  assert.equal(h.clicks.length, 1);
  h.ai.dispose();
  const changed = h.changed;
  h.pending[0]('missing');
  await flush();
  h.result = 'clicked';
  await h.run(600);
  h.ai.action('test');
  h.recv(playerMove());
  await flush();
  assert.equal(h.clicks.length, 1);
  assert.equal(h.changed, changed);
  assert.deepEqual(h.logs, []);
});

test('two instances are independent', async () => {
  const a = ready();
  const b = setup();
  b.login('prontera');
  b.party('prontera');
  await a.run(60);
  await b.run(60);
  b.recv(playerMove());
  await a.run(60);
  await b.run(60);
  assert.equal(a.clicks.length, 1);
  assert.deepEqual(b.clicks, []);
  assert.equal(b.status().state, 'no-leader');
  assert.equal(b.status().idleSec, 60);
});

test('bad input never throws and status stays usable', async () => {
  const h = ready();
  for (const bad of [null, 'x', 42, {}, new Uint8Array(0), new Uint8Array([0xff, 0xff, 1])]) h.ai.onFrame('map', 'in', bad);
  h.recv(withLength(Buffer.concat([pkt(4037, 4), Buffer.from('{not json')])));
  h.recv(json(4037, null));
  h.recv(json(4017, { contexto: 'x' }));
  h.recv(pkt(0x7fc, 10));
  h.ai.onSocketClosed('map');
  await h.run(120);
  assert.equal(h.clicks.length, 1);
  assert.doesNotThrow(() => JSON.stringify(h.status()));
});

test('a page reload forgets the map and party until the next login', async () => {
  const h = ready();
  await h.run(60);
  h.ai.onPageReload();
  await h.run(600);
  assert.deepEqual(h.clicks, []);
  assert.equal(h.status().note, 'Waiting to see which map we are on');
  h.login('prontera');
  h.party('gl_dun01');
  await h.run(120);
  assert.deepEqual(h.clicks, [SELECTOR]);
});

test('a host without clickElement fails softly', async () => {
  let clock = 0;
  const logs = [];
  const ai = plugin.create({ now: () => clock, settings: () => ({}), changed: () => {}, log: (m) => logs.push(m) });
  ai.onFrame('c', 'out', Uint8Array.from(chEnter(ME)));
  ai.onFrame('c', 'in', Uint8Array.from(Buffer.concat([Buffer.alloc(4), charList(ME_GID, 'chics'), zoneServer(ME_GID, 'prontera')])));
  ai.onFrame('m', 'in', Uint8Array.from(partyList([entry(ME, ME_GID, 'chics', 'prontera'), entry(LEADER, LEADER_GID, 'Chefe', 'gl_dun01', { leader: true })])));
  clock = 120_000;
  ai.tick();
  await flush();
  assert.equal(ai.status().lastAction.result, 'failed');
  assert.equal(logs.length, 1);
});
