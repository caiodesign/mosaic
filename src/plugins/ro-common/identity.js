// Who we are: account id, the chosen character's name and the map it is on.
// A trimmed copy of the GameState of ro-classic-idle-helper (no HP/SP/buffs).
// Each plugin instance owns its own Identity.

const { u32, text } = require('./packets');

const CHAR_BLOCK = 175; // CHARACTER_INFO size for packetver >= 20211103
const CHAR_NAME_OFFSET = 108;

const mapName = (raw) => raw.replace(/\.gat$/i, '');

class Identity {
  constructor() {
    this.accountId = null; // AID: what damage packets use as the attacker for players
    this.charId = null; // GID of the chosen character
    this.name = null;
    this.map = null;
    this.characters = new Map(); // GID -> name, from the character list
    this.listeners = {};
  }

  // True when an attacker/mover id is our character: players appear by AID, sometimes by GID.
  isSelf(id) {
    return (this.accountId !== null && id === this.accountId) || (this.charId !== null && id === this.charId);
  }

  // Events:
  //   enterWorld ()   a character was picked and is entering the world (a 'map' event follows)
  //   map (name)      the server put us on a map: entering the world, a warp or a map change
  on(event, fn) {
    (this.listeners[event] ??= []).push(fn);
  }

  emit(event, ...args) {
    for (const fn of this.listeners[event] ?? []) {
      try {
        fn(...args);
      } catch {}
    }
  }

  // Packets the client sends. Returns true when something changed.
  sent(id, p) {
    if (id === 0x65 && p.length >= 6) {
      // CH_ENTER
      this.accountId = u32(p, 2);
      return true;
    }
    return false;
  }

  // Packets the server sends. Returns true when something changed.
  received(id, p) {
    switch (id) {
      case 0x69: // AC_ACCEPT_LOGIN
      case 0xac4:
        if (p.length < 12) return false;
        this.accountId = u32(p, 8);
        return true;

      case 0x6b: // character list (several variants, all end with N fixed-size blocks)
      case 0x99d:
      case 0xb72: {
        const body = p.length - 4;
        for (let at = 4 + (body % CHAR_BLOCK); at + CHAR_BLOCK <= p.length; at += CHAR_BLOCK) {
          this.characters.set(u32(p, at), text(p, at + CHAR_NAME_OFFSET, 24));
        }
        return false;
      }

      case 0x71: // HC_NOTIFY_ZONESVR: the character was picked
      case 0xac5:
        this.charId = u32(p, 2);
        this.name = this.characters.get(this.charId) ?? this.name;
        this.map = mapName(text(p, 6, 16));
        this.emit('enterWorld');
        this.emit('map', this.map);
        return true;

      case 0x91: // ZC_NPCACK_MAPMOVE
      case 0x92: // ZC_NPCACK_SERVERMOVE
      case 0xac7:
        this.map = mapName(text(p, 2, 16));
        this.emit('map', this.map);
        return true;
    }
    return false;
  }
}

module.exports = { Identity, mapName };
