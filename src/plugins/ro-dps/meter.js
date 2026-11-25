// Party DPS meter. Read-only: it only listens to the packets the server sends.
// See docs/dps-meter.md in ro-classic-idle-helper for the full description.
//
// Who is in the party comes from the party list packets; damage from the attack and
// skill packets the server sends for every hit near our character (~14 cells). Hits by
// anyone outside the party (other players, monsters, pets, homunculi) are ignored.
//
// Numbers per member:
//   total   damage since the session started (or the last reset)
//   dps     total / party combat time. Combat time runs while anyone in the party is
//           hitting: the gap between two party hits counts in full up to IDLE_GAP_MS,
//           so time spent in town or walking does not dilute the numbers, and members
//           are compared over the same clock.
//   live    damage in the last `windowSec` seconds / windowSec
//
// Packet layouts: ../ro-common/actions.js (hits) and ../ro-common/party.js (roster).

const { readAction, isAttack } = require('../ro-common/actions');

const IDLE_GAP_MS = 5000;
const STALE_MS = 30000; // no hit from a member for this long while the party fights: "no hits seen"
const ACTIVE_MS = 10000; // the party counts as fighting if it hit something this recently
const AUTO = 'auto';

// now()         ms clock
// windowSec()   live DPS window in seconds
// identity      an Identity (accountId, charId, name, map)
// party         a party roster (../ro-common/party.js), fed by the caller
// skillNames    { [skillId]: name }
function createMeter({ now, windowSec, identity, party, skillNames }) {
  // ---- damage ----------------------------------------------------------------
  let since = now();
  let combatMs = 0;
  let lastPartyHit = null;
  const stats = new Map(); // AID -> { total, hits, last, skills: Map(key -> { damage, hits }), recent: [[t, dmg]] }

  function reset() {
    since = now();
    combatMs = 0;
    lastPartyHit = null;
    stats.clear();
  }

  // The AID a damage source belongs to, or null when it is not one of us.
  function owner(id) {
    const me = identity.accountId;
    if (me !== null && identity.isSelf(id)) return me;
    return party.aidOf(id);
  }

  const windowMs = () => Math.max(1, Number(windowSec()) || 10) * 1000;

  function prune(s, t) {
    const from = t - windowMs();
    let i = 0;
    while (i < s.recent.length && s.recent[i][0] < from) i++;
    if (i) s.recent.splice(0, i);
  }

  // Returns true when the hit was counted.
  function hit(source, target, damage, skill) {
    if (!(damage > 0) || source === target) return false;
    const aid = owner(source);
    if (aid === null) return false;
    const t = now();
    if (lastPartyHit !== null) combatMs += Math.max(0, Math.min(t - lastPartyHit, IDLE_GAP_MS));
    lastPartyHit = t;
    let s = stats.get(aid);
    if (!s) stats.set(aid, (s = { total: 0, hits: 0, last: 0, skills: new Map(), recent: [] }));
    s.total += damage;
    s.hits++;
    s.last = t;
    const key = skill ?? AUTO;
    const k = s.skills.get(key) ?? { damage: 0, hits: 0 };
    k.damage += damage;
    k.hits++;
    s.skills.set(key, k);
    s.recent.push([t, damage]);
    prune(s, t);
    return true;
  }

  // A packet the server sent. Returns true when a hit was counted.
  function packet(id, p) {
    const a = readAction(id, p);
    return a !== null && isAttack(a) && hit(a.source, a.target, a.damage, a.skill);
  }

  // ---- output ----------------------------------------------------------------
  const skillLabel = (key) => (key === AUTO ? 'Auto attack' : skillNames[key] ?? `Skill ${key}`);

  function status() {
    const t = now();
    const me = identity.accountId;
    const ourMap = identity.map;
    const roster = new Map(party.members);
    // Our own character always counts, even with no party.
    if (me !== null && !roster.has(me)) roster.set(me, { aid: me, name: identity.name, map: ourMap, online: true });
    // Damage from members who left the party stays on the board.
    for (const aid of stats.keys()) if (!roster.has(aid)) roster.set(aid, { aid, name: party.nameOf(aid), map: null, online: true, left: true });

    const openGap = lastPartyHit !== null ? Math.max(0, Math.min(t - lastPartyHit, IDLE_GAP_MS)) : 0;
    const combatSec = (combatMs + openGap) / 1000;
    const partyActive = lastPartyHit !== null && t - lastPartyHit < ACTIVE_MS;
    const win = windowMs();
    let total = 0;
    for (const s of stats.values()) total += s.total;

    const rows = [...roster.values()].map((m) => {
      const s = stats.get(m.aid);
      if (s) prune(s, t);
      const self = m.aid === me;
      // Grey flags: why this row may be missing damage. First match wins, never on our own row.
      let away = null;
      if (!self) {
        if (m.left) away = 'left the party';
        else if (!m.online) away = 'offline';
        else if (m.map && ourMap && m.map !== ourMap) away = `in ${m.map}`;
        else if (partyActive && (!s || t - s.last > STALE_MS)) away = 'no hits seen';
      }
      const damage = s?.total ?? 0;
      return {
        aid: m.aid,
        name: (self ? identity.name || m.name : m.name) || `Player ${m.aid}`,
        self,
        away,
        total: damage,
        hits: s?.hits ?? 0,
        share: total ? damage / total : 0,
        dps: combatSec >= 1 ? damage / combatSec : 0,
        live: s ? s.recent.reduce((a, [, d]) => a + d, 0) / (win / 1000) : 0,
        skills: s
          ? [...s.skills.entries()]
              .map(([key, k]) => ({ name: skillLabel(key), damage: k.damage, hits: k.hits, share: damage ? k.damage / damage : 0 }))
              .sort((a, b) => b.damage - a.damage)
          : [],
      };
    });
    rows.sort((a, b) => b.total - a.total || b.self - a.self || a.name.localeCompare(b.name));
    return { since, combatSec, total, windowSec: win / 1000, party: party.name, inParty: party.size > 0, members: rows };
  }

  return { packet, reset, status };
}

module.exports = { createMeter };
