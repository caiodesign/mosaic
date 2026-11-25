// Party roster from the server's party packets: who is in it, where they are, who leads.
// Each plugin instance owns its own roster.
//
// All offsets are from the start of the packet. state: 0 = online, 1 = offline. role: 0 = leader
// (the client sets isPartyLeader = role === 0). Layouts checked against Online.js:
//   0xfb / 0xa44 / 0xae5 ZC_GROUP_LIST(2,3): name[24] @4, then 46 / 50 / 54-byte entries
//   0x104 / 0x1e9 / 0xa43 / 0xae4 ZC_ADD_MEMBER_TO_GROUP(2,3,4): also sent on map change and log in/out
//   0x105 ZC_DELETE_MEMBER_FROM_GROUP: AID @2, name[24] @6
//   0x7fc ZC_CHANGE_GROUP_MASTER: old leader AID @2, new leader AID @6

const { u32, text } = require('./packets');
const { mapName } = require('./identity');

const NAME = 24;
const LEADER = 0;

// identity: an Identity, to know when the member who left is us.
function createParty({ identity }) {
  const members = new Map(); // AID -> { aid, gid, name, map, online, role }
  const byId = new Map(); // AID or GID -> AID
  const seenNames = new Map(); // AID -> name, kept after a member leaves
  let partyName = null;

  function upsert({ aid, gid = null, name, map, online, role }) {
    const m = members.get(aid) ?? { aid, gid: null, role: null };
    Object.assign(m, { name: name || m.name, map: map ? mapName(map) : m.map, online });
    if (gid) m.gid = gid;
    if (role !== undefined) m.role = role;
    if (m.name) seenNames.set(aid, m.name);
    members.set(aid, m);
    byId.set(aid, aid);
    if (m.gid) byId.set(m.gid, aid);
  }

  function clear() {
    members.clear();
    byId.clear();
    partyName = null;
  }

  // Fixed-size member entries after the 24-byte party name:
  // AID, [GID], name[24], map[16], role u8, state u8, [class, level]
  function list(p, size, withGid) {
    if (p.length < 4 + NAME) return false; // too short to be a real list: keep the roster
    clear();
    partyName = text(p, 4, NAME);
    const nameAt = withGid ? 8 : 4;
    const roleAt = nameAt + NAME + 16;
    for (let at = 4 + NAME; at + size <= p.length; at += size) {
      upsert({
        aid: u32(p, at),
        gid: withGid ? u32(p, at + 4) : null,
        name: text(p, at + nameAt, NAME),
        map: text(p, at + nameAt + NAME, 16),
        role: p[at + roleAt],
        online: p[at + roleAt + 1] === 0,
      });
    }
    return true;
  }

  // Add/update: AID, [GID], role u32, [class, level], x, y, state u8, partyName[24], name[24], map[16], ...
  function update(p, withGid, roleAt, stateAt) {
    const nameAt = stateAt + 1 + NAME;
    upsert({
      aid: u32(p, 2),
      gid: withGid ? u32(p, 6) : null,
      role: u32(p, roleAt),
      online: p[stateAt] === 0,
      name: text(p, nameAt, NAME),
      map: text(p, nameAt + NAME, 16),
    });
    partyName ??= text(p, stateAt + 1, NAME);
    return true;
  }

  function left(aid) {
    if (aid === identity.accountId) {
      clear(); // we left the party
      return true;
    }
    const m = members.get(aid);
    members.delete(aid);
    byId.delete(aid);
    if (m?.gid) byId.delete(m.gid);
    return true;
  }

  function leaderChanged(oldAid, newAid) {
    const before = members.get(oldAid);
    const after = members.get(newAid);
    if (before && oldAid !== newAid) before.role = 1;
    if (after) after.role = LEADER;
    return Boolean(before || after);
  }

  // A packet the server sent. Returns true when the roster changed.
  function packet(id, p) {
    switch (id) {
      case 0xfb:
        return list(p, 46, false);
      case 0xa44:
        return list(p, 50, false);
      case 0xae5:
        return list(p, 54, true);
      case 0x104:
      case 0x1e9:
        return update(p, false, 6, 14);
      case 0xa43:
        return update(p, true, 10, 18);
      case 0xae4:
        return update(p, true, 10, 22);
      case 0x105:
        return left(u32(p, 2));
      case 0x7fc:
        return leaderChanged(u32(p, 2), u32(p, 6));
    }
    return false;
  }

  return {
    packet,
    clear,
    members, // read-only for callers
    get name() {
      return partyName;
    },
    get size() {
      return members.size;
    },
    // The member's AID for an AID or GID, or null when it is not in the party.
    aidOf: (id) => byId.get(id) ?? null,
    // The last name seen for an AID, also after the member left.
    nameOf: (aid) => seenNames.get(aid) ?? null,
    leader() {
      for (const m of members.values()) if (m.role === LEADER) return m;
      return null;
    },
  };
}

module.exports = { createParty };
