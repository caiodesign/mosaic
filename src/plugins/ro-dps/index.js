// Party DPS meter plugin: reads the game's WebSocket frames and reports per-member damage.
// One instance per panel/account, so all state lives inside create().

const { createSockets } = require('../ro-common/sockets');
const { Identity } = require('../ro-common/identity');
const { createParty } = require('../ro-common/party');
const { matchesGame, safeContext, OUTDATED_TABLES } = require('../ro-common/game');
const { createMeter } = require('./meter');

// Read-only table, regenerated with `node scripts/gen-ro-tables.mjs` after game updates.
const SKILL_NAMES = require('./skill-names.json');

const DEFAULTS = Object.freeze({ windowSec: 10 });

function emptyStatus(since) {
  return { since, combatSec: 0, total: 0, windowSec: DEFAULTS.windowSec, party: null, inParty: false, members: [] };
}

function create(hostCtx) {
  const ctx = safeContext(hostCtx, DEFAULTS);
  const identity = new Identity();
  const party = createParty({ identity });
  const meter = createMeter({ now: ctx.now, windowSec: () => ctx.settings().windowSec, identity, party, skillNames: SKILL_NAMES });
  identity.on('enterWorld', party.clear); // a new login starts a new party list; damage stays

  let dirty = false; // something status() reports changed while handling a frame
  let warned = false;
  let disposed = false;

  const sockets = createSockets({
    received(id, p) {
      if (identity.received(id, p)) dirty = true;
      if (party.packet(id, p)) dirty = true;
      if (meter.packet(id, p)) dirty = true;
    },
    sent(id, p) {
      if (identity.sent(id, p)) dirty = true;
    },
    // Unknown packets mean the tables are probably out of date. Say so once, without details.
    desync() {
      if (warned) return;
      warned = true;
      ctx.log(OUTDATED_TABLES);
    },
  });

  return {
    onFrame(socketId, direction, bytes) {
      if (disposed) return;
      try {
        dirty = false;
        sockets.frame(socketId, direction, bytes);
        if (dirty) ctx.changed();
      } catch {}
    },

    onSocketClosed(socketId) {
      sockets.close(socketId);
    },

    // Like a new login: the sockets are gone, the damage stays.
    onPageReload() {
      sockets.clear();
    },

    status() {
      try {
        return meter.status();
      } catch {
        let since = null;
        try {
          since = ctx.now();
        } catch {}
        return emptyStatus(since);
      }
    },

    action(name) {
      if (disposed || name !== 'reset') return;
      try {
        meter.reset();
        ctx.changed();
      } catch {}
    },

    dispose() {
      disposed = true;
      sockets.clear();
    },
  };
}

module.exports = {
  id: 'ro-dps',
  name: 'DPS meter',
  description: "Your DPS and your party's in the panel bar. The button opens the full board with a per-skill breakdown.",
  matches: matchesGame,
  needs: { websocket: true },
  ui: { panel: true }, // the board is drawn by src/ui/plugins/ro-dps.js
  defaults: DEFAULTS,
  create,
};
