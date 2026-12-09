const test = require('node:test');
const assert = require('node:assert/strict');
const plugin = require('../src/plugins/ro-dps');
const { PacketStream } = require('../src/plugins/ro-common/packets');

// ---- synthetic packets (layouts from docs/dps-meter.md of ro-classic-idle-helper) ----

const ME = 77;
const ME_GID = 5;
const PRIEST = 501;
const HUNTER = 502;
const HUNTER_GID = 9502;
const STRANGER = 900;
const MOB = 110001;

const pkt = (id, size, fill) => {
  const b = Buffer.alloc(size);
  b.writeUInt16LE(id, 0);
  if (fill) fill(b);
  return b;
};
// Variable-length packet: fixes the u16 length @2.
const withLength = (b) => (b.writeUInt16LE(b.length, 2), b);

// ZC_GROUP_LIST3 (0xae5) entry: AID, GID, name[24], map[16], role, state, class, level
const entry3 = (aid, gid, name, map, online = true) => {
  const b = Buffer.alloc(54);
  b.writeUInt32LE(aid, 0);
  b.writeUInt32LE(gid, 4);
  b.write(name, 8, 'latin1');
  b.write(map + '.gat', 32, 'latin1');
  b[49] = online ? 0 : 1;
  return b;
};
const list3 = (party, entries) => withLength(Buffer.concat([pkt(0xae5, 28, (b) => b.write(party, 4, 'latin1')), ...entries]));
// ZC_GROUP_LIST (0xfb) entry: AID, name[24], map[16], role, state
const entry1 = (aid, name, map, online = true) => {
  const b = Buffer.alloc(46);
  b.writeUInt32LE(aid, 0);
  b.write(name, 4, 'latin1');
  b.write(map + '.gat', 28, 'latin1');
  b[45] = online ? 0 : 1;
  return b;
};
const list1 = (party, entries) => withLength(Buffer.concat([pkt(0xfb, 28, (b) => b.write(party, 4, 'latin1')), ...entries]));
// ZC_ADD_MEMBER_TO_GROUP4 (0xae4): AID, GID, role, class, level, x, y, state, partyName, name, map
const addMember4 = (aid, gid, name, map, online = true) =>
  pkt(0xae4, 89, (b) => {
    b.writeUInt32LE(aid, 2);
    b.writeUInt32LE(gid, 6);
    b[22] = online ? 0 : 1;
    b.write('Os Idlers', 23, 'latin1');
    b.write(name, 47, 'latin1');
    b.write(map + '.gat', 71, 'latin1');
  });
// ZC_ADD_MEMBER_TO_GROUP (0x104): AID, role, x, y, state, partyName, name, map
const addMember1 = (aid, name, map, online = true) =>
  pkt(0x104, 79, (b) => {
    b.writeUInt32LE(aid, 2);
    b[14] = online ? 0 : 1;
    b.write('Os Idlers', 15, 'latin1');
    b.write(name, 39, 'latin1');
    b.write(map + '.gat', 63, 'latin1');
  });
const leave = (aid, name) => pkt(0x105, 31, (b) => (b.writeUInt32LE(aid, 2), b.write(name, 6, 'latin1')));

// ZC_NOTIFY_ACT3 (0x8c8): src, target, startTime, attackMT, attackedMT, damage i32 @22, pad, count @27, action @29, left i32 @30
const act3 = (src, dmg, action = 0, left = 0, target = MOB) =>
  pkt(0x8c8, 34, (b) => {
    b.writeUInt32LE(src, 2);
    b.writeUInt32LE(target, 6);
    b.writeInt32LE(dmg, 22);
    b.writeInt16LE(1, 27);
    b[29] = action;
    b.writeInt32LE(left, 30);
  });
// ZC_NOTIFY_ACT (0x8a): damage i16 @22, count @24, action @26, left i16 @27
const act = (src, dmg, action = 0, left = 0) =>
  pkt(0x8a, 29, (b) => (b.writeUInt32LE(src, 2), b.writeUInt32LE(MOB, 6), b.writeInt16LE(dmg, 22), (b[26] = action), b.writeInt16LE(left, 27)));
// ZC_NOTIFY_ACT2 (0x2e1): damage i32 @22, count @26, action @28, left i32 @29
const act2 = (src, dmg, action = 0, left = 0) =>
  pkt(0x2e1, 33, (b) => (b.writeUInt32LE(src, 2), b.writeUInt32LE(MOB, 6), b.writeInt32LE(dmg, 22), (b[28] = action), b.writeInt32LE(left, 29)));
// ZC_NOTIFY_SKILL2 (0x1de): skid, src, target, startTime, attackMT, attackedMT, damage i32 @24, level, count, action
const skill2 = (skid, src, dmg) =>
  pkt(0x1de, 33, (b) => (b.writeUInt16LE(skid, 2), b.writeUInt32LE(src, 4), b.writeUInt32LE(MOB, 8), b.writeInt32LE(dmg, 24), b.writeInt16LE(3, 30), (b[32] = 6)));
// ZC_NOTIFY_SKILL (0x114): damage i16 @24
const skill = (skid, src, dmg) => pkt(0x114, 31, (b) => (b.writeUInt16LE(skid, 2), b.writeUInt32LE(src, 4), b.writeUInt32LE(MOB, 8), b.writeInt16LE(dmg, 24)));
// ZC_NOTIFY_SKILL_POSITION (0x115): x @24, y @26, damage i16 @28
const skillPos = (skid, src, dmg) => pkt(0x115, 35, (b) => (b.writeUInt16LE(skid, 2), b.writeUInt32LE(src, 4), b.writeUInt32LE(MOB, 8), b.writeInt16LE(dmg, 28)));
const mapMove = (map) => pkt(0x91, 22, (b) => b.write(map + '.gat', 2, 'latin1'));

// CH_ENTER (sent), then the character server's 4 raw bytes, the character list and the zone server notice.
const chEnter = (aid) => pkt(0x65, 17, (b) => b.writeUInt32LE(aid, 2));
const charList = (gid, name) => withLength(pkt(0xb72, 179, (b) => (b.writeUInt32LE(gid, 4), b.write(name, 112, 'latin1'))));
const zoneServer = (gid, map) => pkt(0xac5, 156, (b) => (b.writeUInt32LE(gid, 2), b.write(map + '.gat', 6, 'latin1')));

// ---- a plugin instance with a controlled clock ----

function setup({ windowSec = 10 } = {}) {
  const h = { clock: 1_000_000, changed: 0, logs: [] };
  const ctx = {
    now: () => h.clock,
    settings: () => ({ ...plugin.defaults, windowSec }),
    changed: () => h.changed++,
    log: (msg) => h.logs.push(msg),
  };
  const dps = plugin.create(ctx);
  h.dps = dps;
  h.tick = (ms) => (h.clock += ms);
  h.recv = (buf, socket = 'map') => dps.onFrame(socket, 'in', Uint8Array.from(buf));
  h.send = (buf, socket = 'map') => dps.onFrame(socket, 'out', Uint8Array.from(buf));
  h.status = () => dps.status();
  h.row = (name, st = dps.status()) => st.members.find((m) => m.name === name);
  h.login = ({ aid = ME, gid = ME_GID, name = 'chics', map = 'gl_dun01', socket = 'char' } = {}) => {
    h.send(chEnter(aid), socket);
    h.recv(Buffer.concat([Buffer.alloc(4, 0xab), charList(gid, name), zoneServer(gid, map)]), socket);
  };
  return h;
}

// Logged in, in a party of three on the same map.
function party() {
  const h = setup();
  h.login();
  h.recv(list3('Os Idlers', [entry3(ME, ME_GID, 'chics', 'gl_dun01'), entry3(PRIEST, 9501, 'Sacer', 'gl_dun01'), entry3(HUNTER, HUNTER_GID, 'Arrow', 'gl_dun01')]));
  return h;
}

// The hits of tools/selftest-dps.mjs: at +0s, +1s, +2s, status read at +3s.
function fight(h) {
  h.recv(act3(ME, 100));
  h.tick(1000);
  h.recv(act3(ME, 200, 10, 50)); // critical + left hand
  h.recv(act3(ME, 999, 1)); // pick up: not damage
  h.recv(act3(ME, 0, 11)); // lucky dodge
  h.tick(1000);
  // Two packets in one frame, split across two frames at an awkward boundary.
  const both = Buffer.concat([skill2(46, HUNTER, 3000), act(HUNTER_GID, 400, 8)]);
  h.recv(both.subarray(0, 20));
  h.recv(both.subarray(20));
  h.recv(skill2(28, PRIEST, -30000)); // heal-style sentinel: ignored
  h.recv(skill2(156, PRIEST, 500)); // Holy Light
  h.recv(act3(STRANGER, 10000));
  h.recv(skill2(46, STRANGER, 10000));
  h.tick(1000);
}

// ---- plugin shape ----

test('the plugin matches only the game origin', () => {
  assert.equal(plugin.id, 'ro-dps');
  assert.deepEqual(plugin.needs, { websocket: true });
  assert.deepEqual({ ...plugin.defaults }, { windowSec: 10 });
  assert.equal(plugin.matches('https://play.roclassicidle.com.br/'), true);
  assert.equal(plugin.matches('https://play.roclassicidle.com.br/index.html?x=1'), true);
  assert.equal(plugin.matches('http://play.roclassicidle.com.br/'), false);
  assert.equal(plugin.matches('https://roclassicidle.com.br/'), false);
  assert.equal(plugin.matches('https://play.roclassicidle.com.br.evil.com/'), false);
  assert.equal(plugin.matches('not a url'), false);
  assert.equal(plugin.matches(undefined), false);
});

test('before anything is seen the status is empty and serialisable', () => {
  const h = setup();
  const st = h.status();
  assert.deepEqual(st, { since: 1_000_000, combatSec: 0, total: 0, windowSec: 10, party: null, inParty: false, members: [] });
});

// ---- ported from tools/selftest-dps.mjs ----

test('the party list fills the roster', () => {
  const st = party().status();
  assert.equal(st.party, 'Os Idlers');
  assert.equal(st.inParty, true);
  assert.deepEqual(st.members.map((m) => m.name).sort(), ['Arrow', 'Sacer', 'chics']);
  assert.equal(st.total, 0);
});

test('hits are attributed to party members only', () => {
  const h = party();
  fight(h);
  const st = h.status();
  const me = h.row('chics', st);
  const hunter = h.row('Arrow', st);
  const priest = h.row('Sacer', st);
  assert.equal(me.total, 350);
  assert.equal(me.hits, 2);
  assert.equal(me.self, true);
  assert.equal(me.aid, ME);
  assert.equal(hunter.total, 3400, 'skill by AID + auto attack by GID');
  assert.equal(priest.total, 500);
  assert.equal(st.total, 4250);
  assert.equal(st.members[0].name, 'Arrow', 'sorted by damage');
  assert.ok(Math.abs(hunter.share - 3400 / 4250) < 1e-9);
  assert.equal(st.combatSec, 3); // hits at +0, +1s, +2s, last hit 1s ago
  assert.equal(hunter.dps, 3400 / 3);
  assert.equal(hunter.live, 3400 / 10);
  assert.deepEqual(
    hunter.skills.map((s) => [s.name, s.damage, s.hits]),
    [
      ['Double Strafe', 3000, 1],
      ['Auto attack', 400, 1],
    ],
  );
  assert.ok(Math.abs(hunter.skills[0].share - 3000 / 3400) < 1e-9);
  assert.equal(priest.skills[0].name, 'Holy Light');
  assert.equal(me.away, null);
  assert.deepEqual(JSON.parse(JSON.stringify(st)), st, 'plain JSON data');
});

test('a long pause adds at most 5 s to the combat clock and empties the live window', () => {
  const h = party();
  fight(h);
  h.tick(60_000);
  h.recv(act3(ME, 650));
  const st = h.status();
  assert.equal(st.combatSec, 2 + 5); // 2 s banked before the pause, the pause counts as 5 s
  assert.equal(h.row('chics', st).total, 1000);
  assert.equal(h.row('chics', st).live, 65);
  assert.equal(h.row('Arrow', st).live, 0);
  assert.equal(h.row('Arrow', st).away, 'no hits seen', 'party fights, hunter silent for over 30 s');
});

test('a member changing map is flagged and keeps the damage', () => {
  const h = party();
  fight(h);
  h.recv(addMember4(HUNTER, HUNTER_GID, 'Arrow', 'prontera'));
  const hunter = h.row('Arrow');
  assert.equal(hunter.away, 'in prontera');
  assert.equal(hunter.total, 3400);
});

test('a member who leaves keeps the damage, is flagged and no longer counted', () => {
  const h = party();
  fight(h);
  h.recv(leave(PRIEST, 'Sacer'));
  assert.equal(h.row('Sacer').away, 'left the party');
  h.recv(skill2(156, PRIEST, 500));
  assert.equal(h.row('Sacer').total, 500);
  assert.equal(h.status().inParty, true);
});

test('reset clears the stats and the clock but keeps the roster', () => {
  const h = party();
  fight(h);
  h.recv(leave(PRIEST, 'Sacer'));
  const changed = h.changed;
  h.tick(500);
  h.dps.action('reset');
  assert.ok(h.changed > changed);
  const st = h.status();
  assert.equal(st.total, 0);
  assert.equal(st.combatSec, 0);
  assert.equal(st.since, h.clock);
  assert.deepEqual(st.members.map((m) => m.name).sort(), ['Arrow', 'chics']);
  assert.ok(st.members.every((m) => m.total === 0 && m.hits === 0 && m.skills.length === 0));
});

test('older list format (0xfb) replaces the roster; solo play counts our damage', () => {
  const h = party();
  fight(h);
  h.dps.action('reset');
  h.recv(list1('Solo', [entry1(ME, 'chics', 'gl_dun01')]));
  h.recv(act3(ME, 10));
  const st = h.status();
  assert.equal(st.party, 'Solo');
  assert.deepEqual(st.members.map((m) => [m.name, m.total]), [['chics', 10]]);
});

// ---- framing ----

test('a packet split into one-byte frames is reassembled', () => {
  const h = party();
  for (const byte of act3(ME, 123)) h.recv([byte]);
  assert.equal(h.row('chics').total, 123);
});

test('several packets in one frame are all read', () => {
  const h = party();
  h.recv(Buffer.concat([act3(ME, 1), skill(5, ME, 20), skillPos(7, ME, 300), act2(ME, 4000), mapMove('gl_dun01')]));
  const me = h.row('chics');
  assert.equal(me.total, 4321);
  assert.equal(me.hits, 4);
  assert.deepEqual(me.skills.map((s) => s.name), ['Auto attack', 'Magnum Break', 'Bash']);
});

test('the 4 raw bytes after CH_ENTER are skipped', () => {
  const h = setup();
  h.login();
  const me = h.status().members[0];
  assert.equal(me.name, 'chics', 'character list read after the raw bytes');
  assert.equal(me.self, true);
  h.recv(act3(ME, 50));
  assert.equal(h.row('chics').total, 50);
});

test('the 4 raw bytes may arrive in their own frames', () => {
  const h = setup();
  h.send(chEnter(ME), 'char');
  h.recv([1, 2], 'char');
  h.recv([3], 'char');
  h.recv(Buffer.concat([Buffer.from([4]), charList(ME_GID, 'chics'), zoneServer(ME_GID, 'gl_dun01')]), 'char');
  assert.equal(h.status().members[0].name, 'chics');
  assert.equal(h.logs.length, 0, 'no desync');
});

test('the CH_ENTER skip is per socket and only before the server has sent data', () => {
  const h = setup();
  // Another socket that already received data: CH_ENTER there must not skip anything.
  h.recv(mapMove('prontera'), 'other');
  h.send(chEnter(ME), 'other');
  h.recv(mapMove('geffen'), 'other');
  // The CH_ENTER on 'char' does not affect the 'map' socket either.
  h.send(chEnter(ME), 'char');
  h.recv(act3(ME, 70), 'map');
  assert.equal(h.row('chics') ?? null, null, 'no name yet');
  const st = h.status();
  assert.equal(st.members[0].total, 70);
  assert.equal(h.logs.length, 0, 'no desync');
});

test('closing a socket drops its half-received packet', () => {
  const h = party();
  h.recv(act3(ME, 999).subarray(0, 10));
  h.dps.onSocketClosed('map');
  h.recv(act3(ME, 5));
  assert.equal(h.row('chics').total, 5);
});

test('a page reload drops all buffers but keeps the damage', () => {
  const h = party();
  h.recv(act3(ME, 40));
  h.recv(act3(ME, 999).subarray(0, 10));
  h.recv(act3(ME, 999).subarray(0, 7), 'other');
  h.dps.onPageReload();
  h.recv(act3(ME, 2));
  h.recv(act3(ME, 3), 'other');
  assert.equal(h.row('chics').total, 45);
});

// ---- damage rules ----

test('non-damage actions are ignored', () => {
  const h = party();
  for (const action of [1, 2, 3, 5, 6, 7, 11, 12]) {
    h.recv(act3(ME, 100, action));
    h.recv(act(ME, 100, action));
    h.recv(act2(ME, 100, action));
  }
  assert.equal(h.row('chics').total, 0);
  for (const action of [0, 4, 8, 9, 10, 13]) h.recv(act(ME, 1, action));
  assert.equal(h.row('chics').hits, 6);
});

test('zero and negative skill damage are ignored', () => {
  const h = party();
  h.recv(skill2(28, ME, -30000));
  h.recv(skill(28, ME, -30000));
  h.recv(skillPos(28, ME, -1));
  h.recv(skill2(34, ME, 0));
  assert.equal(h.row('chics').total, 0);
  assert.equal(h.status().combatSec, 0, 'ignored hits do not start the clock');
});

test('skill damage is the total over all hits', () => {
  const h = party();
  h.recv(skill2(46, HUNTER, 3000)); // count 3 is display only
  assert.equal(h.row('Arrow').total, 3000);
  assert.equal(h.row('Arrow').hits, 1);
});

test('left-hand damage is added, negative left-hand damage is not subtracted', () => {
  const h = party();
  h.recv(act3(ME, 100, 0, 30));
  h.recv(act(ME, 100, 0, 20));
  h.recv(act2(ME, 100, 0, 10));
  h.recv(act3(ME, 100, 0, -50));
  assert.equal(h.row('chics').total, 460);
});

test('hits on oneself and by strangers are ignored', () => {
  const h = party();
  h.recv(act3(ME, 100, 0, 0, ME));
  h.recv(act3(STRANGER, 100));
  h.recv(act3(MOB, 100, 0, 0, ME));
  assert.equal(h.status().total, 0);
  assert.equal(h.status().members.length, 3);
});

test('a member is recognised by GID as well as by AID', () => {
  const h = party();
  h.recv(act3(HUNTER_GID, 10));
  h.recv(act3(HUNTER, 20));
  assert.equal(h.row('Arrow').total, 30);
  assert.equal(h.row('Arrow').aid, HUNTER);
  h.recv(act3(ME_GID, 7)); // our own character id counts as us too
  assert.equal(h.row('chics').total, 7);
});

test('a member update (0x104) adds a member without a full list', () => {
  const h = setup();
  h.login();
  h.recv(act3(HUNTER, 10));
  assert.equal(h.status().total, 0, 'unknown until the party is known');
  h.recv(addMember1(HUNTER, 'Arrow', 'gl_dun01'));
  h.recv(act3(HUNTER, 10));
  const st = h.status();
  assert.equal(st.party, 'Os Idlers');
  assert.equal(h.row('Arrow', st).total, 10);
});

test('when we leave the party the roster is cleared, the damage stays', () => {
  const h = party();
  fight(h);
  h.recv(leave(ME, 'chics'));
  const st = h.status();
  assert.equal(st.inParty, false);
  assert.equal(st.party, null);
  assert.equal(h.row('Arrow', st).away, 'left the party');
  assert.equal(h.row('chics', st).away, null);
  h.recv(act3(HUNTER, 10));
  assert.equal(h.row('Arrow').total, 3400);
});

test('a new login clears the roster but keeps the damage', () => {
  const h = party();
  fight(h);
  h.login({ socket: 'char2' });
  const st = h.status();
  assert.equal(st.inParty, false);
  assert.equal(st.total, 4250);
  assert.equal(h.row('Arrow', st).away, 'left the party');
  assert.equal(h.row('chics', st).total, 350);
});

test('AC_ACCEPT_LOGIN (0x69) also tells us our account id', () => {
  const h = setup();
  h.recv(withLength(pkt(0x69, 64, (b) => b.writeUInt32LE(ME, 8))), 'login');
  h.recv(act3(ME, 9));
  assert.equal(h.status().members[0].total, 9);
  assert.equal(h.status().members[0].name, `Player ${ME}`);
});

// ---- clock and windows ----

test('the combat clock caps every gap at 5 s', () => {
  const h = party();
  h.recv(act3(ME, 1));
  h.tick(3000);
  h.recv(act3(HUNTER, 1)); // +3 s
  h.tick(7000);
  h.recv(act3(PRIEST, 1)); // +5 s (capped)
  assert.equal(h.status().combatSec, 8);
  h.tick(2000);
  assert.equal(h.status().combatSec, 10, 'the open gap counts');
  h.tick(100_000);
  assert.equal(h.status().combatSec, 13, 'the open gap is capped too');
  assert.equal(h.row('chics').dps, 1 / 13);
});

test('dps is 0 until a second of combat has passed', () => {
  const h = party();
  h.recv(act3(ME, 500));
  h.tick(500);
  assert.equal(h.row('chics').dps, 0);
  h.tick(500);
  assert.equal(h.row('chics').dps, 500);
});

test('the live window follows the windowSec setting', () => {
  const h = setup({ windowSec: 5 });
  h.login();
  h.recv(act3(ME, 100));
  h.tick(3000);
  h.recv(act3(ME, 200));
  let st = h.status();
  assert.equal(st.windowSec, 5);
  assert.equal(st.members[0].live, 300 / 5);
  h.tick(2500); // the first hit is now 5.5 s old
  assert.equal(h.status().members[0].live, 200 / 5);
  h.tick(3000);
  st = h.status();
  assert.equal(st.members[0].live, 0);
  assert.equal(st.members[0].total, 300);
});

test('a bad windowSec falls back to a sane value', () => {
  const h = setup({ windowSec: 'abc' });
  assert.equal(h.status().windowSec, 10);
  assert.equal(setup({ windowSec: 0.1 }).status().windowSec, 1);
});

// ---- grey flags ----

test('grey flags: offline, other map, no hits seen; first match wins; never on our row', () => {
  const h = setup();
  h.login();
  h.recv(
    list3('Os Idlers', [
      entry3(ME, ME_GID, 'chics', 'gl_dun01'),
      entry3(PRIEST, 9501, 'Sacer', 'payon', false), // offline and elsewhere: offline wins
      entry3(HUNTER, HUNTER_GID, 'Arrow', 'prontera'),
      entry3(600, 9600, 'Quiet', 'gl_dun01'),
    ]),
  );
  let st = h.status();
  assert.equal(h.row('Sacer', st).away, 'offline');
  assert.equal(h.row('Arrow', st).away, 'in prontera');
  assert.equal(h.row('Quiet', st).away, null, 'the party is not fighting yet');
  h.recv(act3(ME, 10));
  st = h.status();
  assert.equal(h.row('Quiet', st).away, 'no hits seen');
  assert.equal(h.row('chics', st).away, null);
  // We move map: now the others on gl_dun01 are elsewhere, we never are.
  h.recv(mapMove('prontera'));
  st = h.status();
  assert.equal(h.row('Arrow', st).away, 'no hits seen');
  assert.equal(h.row('Quiet', st).away, 'in gl_dun01');
  assert.equal(h.row('chics', st).away, null);
  // A member who hit within 30 s is not flagged; after 10 s of party silence nobody is.
  h.recv(addMember4(600, 9600, 'Quiet', 'prontera'));
  h.recv(act3(600, 10));
  h.tick(20_000);
  h.recv(act3(ME, 10));
  assert.equal(h.row('Quiet').away, null);
  h.tick(11_000);
  st = h.status();
  assert.equal(h.row('Arrow', st).away, null);
});

test('a member coming back online clears the offline flag', () => {
  const h = party();
  h.recv(addMember4(HUNTER, HUNTER_GID, 'Arrow', 'gl_dun01', false));
  assert.equal(h.row('Arrow').away, 'offline');
  h.recv(addMember4(HUNTER, HUNTER_GID, 'Arrow', 'gl_dun01', true));
  assert.equal(h.row('Arrow').away, null);
});

// ---- isolation and robustness ----

test('two instances do not share state', () => {
  const a = setup();
  const b = setup();
  a.login();
  b.login({ aid: HUNTER, gid: HUNTER_GID, name: 'Arrow' });
  a.recv(act3(ME, 100).subarray(0, 10)); // half a packet left pending in a
  b.recv(act3(HUNTER, 7));
  a.recv(act3(ME, 100).subarray(10));
  assert.deepEqual(a.status().members.map((m) => [m.name, m.total]), [['chics', 100]]);
  assert.deepEqual(b.status().members.map((m) => [m.name, m.total]), [['Arrow', 7]]);
  a.recv(list3('A team', [entry3(PRIEST, 1, 'Sacer', 'gl_dun01')]));
  assert.equal(b.status().party, null);
  a.dps.action('reset');
  assert.equal(b.status().total, 7);
});

test('a garbled frame does not break later packets', () => {
  const h = party();
  h.recv([0xff, 0xff, 1, 2, 3, 4, 5, 6, 7, 8]); // unknown id: the buffer is dropped
  h.recv(act3(ME, 11));
  h.recv(Buffer.concat([pkt(0xae5, 4, (b) => b.writeUInt16LE(2, 2)), act3(ME, 999)])); // impossible variable length
  h.recv(act3(ME, 22));
  h.recv(pkt(0xfb, 6, (b) => b.writeUInt16LE(6, 2))); // party list too short for its name: ignored
  h.recv(pkt(0x105, 31)); // someone with AID 0 leaves
  h.recv(act3(ME, 33));
  assert.equal(h.row('chics').total, 66);
  assert.equal(h.status().party, 'Os Idlers', 'the short list did not wipe the roster');
  assert.equal(h.logs.length, 1, 'logged once');
  assert.ok(!/0x|ffff|65535/i.test(h.logs[0]), 'no packet details in the log');
});

test('bad input never throws', () => {
  const h = party();
  for (const bad of [null, undefined, 'text', 42, {}, [], new Uint8Array(0), new ArrayBuffer(3)]) {
    h.dps.onFrame('map', 'in', bad);
    h.dps.onFrame('map', 'out', bad);
  }
  h.dps.onFrame('map', 'sideways', Uint8Array.from(act3(ME, 5)));
  h.dps.onFrame(undefined, 'in', Uint8Array.from(act3(ME, 5)));
  // Random noise on its own socket.
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 256;
  for (let i = 0; i < 300; i++) {
    const frame = new Uint8Array(1 + (rand() % 80));
    for (let j = 0; j < frame.length; j++) frame[j] = rand();
    h.dps.onFrame('noise', i % 2 ? 'in' : 'out', frame);
  }
  h.dps.onSocketClosed('nope');
  h.dps.action('explode', { x: 1 });
  h.dps.action();
  assert.doesNotThrow(() => JSON.stringify(h.status()));
  h.recv(act3(ME, 5));
  assert.ok(h.row('chics').total >= 5);
});

test('a throwing ctx does not escape', () => {
  const boom = () => {
    throw new Error('boom');
  };
  let t = 0;
  const dps = plugin.create({ now: () => t, settings: boom, changed: boom, log: boom });
  dps.onFrame('s', 'in', new Uint8Array([0xff, 0xff, 0]));
  dps.onFrame('s', 'out', Uint8Array.from(chEnter(ME)));
  dps.onFrame('s2', 'in', Uint8Array.from(act3(ME, 5)));
  t = 2000;
  assert.equal(dps.status().members[0].total, 5);
  assert.equal(dps.status().windowSec, 10);
  dps.action('reset');
});

test('ctx.changed is called when the status changes, not for unrelated packets', () => {
  const h = party();
  let before = h.changed;
  h.recv(act3(ME, 1));
  assert.equal(h.changed, before + 1);
  before = h.changed;
  h.recv(act3(STRANGER, 1));
  h.recv(pkt(0x7f, 6)); // server tick
  assert.equal(h.changed, before);
  h.recv(Buffer.concat([act3(ME, 1), act3(ME, 1)]));
  assert.ok(h.changed > before);
});

test('dispose stops the instance', () => {
  const h = party();
  h.recv(act3(ME, 5));
  h.dps.dispose();
  h.recv(act3(ME, 5));
  h.dps.action('reset');
  h.dps.onPageReload();
  h.dps.onSocketClosed('map');
  assert.equal(h.row('chics').total, 5);
});

test('PacketStream takes its length table from the constructor', () => {
  const got = [];
  const s1 = new PacketStream({ 1: 3, 2: -1 }, (id, p) => got.push([id, [...p]]));
  const s2 = new PacketStream({}, (id) => got.push(['other', id]), (id) => got.push(['desync', id]));
  s1.push(new Uint8Array([1, 0, 9, 2, 0, 5, 0, 7]));
  s1.push(new Uint8Array([1, 0]));
  s1.push(new Uint8Array([1]));
  s2.push(new Uint8Array([1, 0, 9]));
  assert.deepEqual(got, [
    [1, [1, 0, 9]],
    [2, [2, 0, 5, 0, 7]],
    [1, [1, 0, 1]],
    ['desync', 1],
  ]);
});
