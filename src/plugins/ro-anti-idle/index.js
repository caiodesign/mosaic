// Anti-idle: the server puts a character to sleep after 30 minutes standing still in a town.
// When ours has been idle in a town for `idleMinutes` and the party leader is online on another
// map, press the game's "teleport to the party leader" button.
// It always watches the game (so it knows the party and map when switched on mid-session), and only presses
// the button while the player has its switch on (ctx.active()).
//
// Activity (resets the idle timer), checked against the client's packet readers in Online.js:
//   0x87 ZC_NOTIFY_PLAYERMOVE (12)  our own walk: moveStartTime @2, pos2 @6 (only ever about us, no id)
//   0x86 ZC_NOTIFY_MOVE (16)        someone's walk: GID @2; counts when it is us
//   0x88 ZC_STOPMOVE (10)           AID @2, x @6, y @8; counts when it is us
//   0x35f CZ_REQUEST_MOVE2 (5, sent) the client asks to walk (packetver >= 20180307 uses it, not 0x85)
//   our attacks and skills (../ro-common/actions.js), entering a map or warping (identity 'map')
// Server verdicts, JSON from offset 4 (variable length):
//   4037 ZC_RAGIDLE_SONO   { dormindo: true, cidade, restanteMs, ... } while asleep; a summary without
//                          dormindo after waking; { recusa } when the server refused to start the sleep
//   4036 CZ_RAGIDLE_SONO_ACAO (sent) { acao: 'iniciar' } when the player chose to sleep
//   4017 ZC_RAGIDLE_BOT    { personagemId, contexto: { mapa, ehCidade, ... } }

const { createSockets } = require('../ro-common/sockets');
const { Identity, mapName } = require('../ro-common/identity');
const { createParty } = require('../ro-common/party');
const { readAction, isAttack } = require('../ro-common/actions');
const { u32 } = require('../ro-common/packets');
const { matchesGame, safeContext, OUTDATED_TABLES } = require('../ro-common/game');
const { TOWNS } = require('./towns');

const DEFAULTS = Object.freeze({ idleMinutes: 2 });
const BUTTON = 'button.ph-ir-ao-lider';
const COOLDOWN_MS = 30_000; // after any attempt
const MAX_COOLDOWN_MS = 5 * 60_000; // attempts that changed nothing back off up to this
const CHOSEN_SLEEP_MS = 60_000; // a sleep that follows the player's own "sleep" request this closely was chosen

const SONO = 4037;
const SONO_ACAO = 4036;
const BOT = 4017;

// JSON carried after the 4-byte header, or null.
function readJson(p) {
  try {
    const raw = new TextDecoder().decode(p.subarray(4)).replace(/\0+$/, '');
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

// "1m 40s", "40s", "2m"
function duration(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (!m) return `${s}s`;
  return s ? `${m}m ${s}s` : `${m}m`;
}

function ago(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec} s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  return `${Math.floor(sec / 3600)} h ago`;
}

const FAILURE_NOTES = {
  missing: 'Teleport button not found',
  disabled: 'Teleport button is disabled',
  failed: 'Teleport did not work',
};

function create(hostCtx) {
  const ctx = safeContext(hostCtx, DEFAULTS);
  const identity = new Identity();
  const party = createParty({ identity });
  const townVerdicts = new Map(); // map -> boolean, from the server

  let lastActivity = null; // ms; null until we know which map we are on
  let streak = 0; // attempts since the last activity
  let loggedStreak = false;
  let nextTryAt = 0;
  let lastAttemptAt = null;
  let inFlight = false;
  let lastAction = null; // { at, trigger: 'idle' | 'sleep' | 'test', result }
  let lastClickAt = null;
  let asleep = false; // the server says we are asleep
  let sleepPending = false; // asleep in town and not chosen: one attempt is due
  let chosenSleepAt = null;
  let warned = false;
  let disposed = false;
  let lastKey = '';

  // A host without the switch (tests, older hosts) counts as switched on.
  const isActive = () => {
    try {
      return typeof hostCtx.active === 'function' ? hostCtx.active() === true : true;
    } catch {
      return false;
    }
  };

  const idleMs = () => Math.max(0.5, Number(ctx.settings().idleMinutes) || DEFAULTS.idleMinutes) * 60_000;

  function isTown(map) {
    if (!map) return false;
    if (townVerdicts.has(map)) return townVerdicts.get(map);
    return TOWNS.has(map);
  }

  // Our character moved or acted: the idle timer and the back-off start over (the plain 30 s stays).
  function activity() {
    lastActivity = ctx.now();
    streak = 0;
    loggedStreak = false;
    if (lastAttemptAt !== null) nextTryAt = Math.min(nextTryAt, lastAttemptAt + COOLDOWN_MS);
  }

  identity.on('enterWorld', party.clear);
  identity.on('map', () => {
    asleep = false;
    sleepPending = false;
    activity();
  });

  // Why we can't teleport, or null when the leader is online on another map.
  function noLeaderReason() {
    const leader = party.size ? party.leader() : null;
    if (!leader) return 'No party leader to teleport to';
    if (identity.accountId === null) return 'Waiting for the login to know who we are';
    if (leader.aid === identity.accountId) return 'You lead the party: nobody to teleport to';
    if (!leader.online) return 'The party leader is offline';
    if (!leader.map || !identity.map) return "The party leader's map is not known yet";
    if (leader.map === identity.map) return 'The party leader is on this map';
    return null;
  }

  function sleepPacket(p) {
    const s = readJson(p);
    if (!s || s.recusa) return;
    if (s.dormindo === true) {
      const chosen = chosenSleepAt !== null && ctx.now() - chosenSleepAt < CHOSEN_SLEEP_MS;
      if (s.cidade === true && identity.map) townVerdicts.set(identity.map, true);
      if (!asleep) sleepPending = s.cidade === true && !chosen;
      asleep = true;
    } else {
      // The summary after waking up.
      asleep = false;
      sleepPending = false;
    }
  }

  function botPacket(p) {
    const b = readJson(p);
    const c = b && b.contexto;
    if (!c || typeof c !== 'object' || typeof c.ehCidade !== 'boolean' || typeof c.mapa !== 'string' || !c.mapa) return;
    if (b.personagemId != null && identity.charId !== null && b.personagemId !== identity.charId) return;
    townVerdicts.set(mapName(c.mapa.toLowerCase()), c.ehCidade);
  }

  function received(id, p) {
    identity.received(id, p);
    party.packet(id, p);
    switch (id) {
      case 0x87:
        return activity();
      case 0x86:
      case 0x88:
        if (identity.isSelf(u32(p, 2))) activity();
        return;
      case SONO:
        return sleepPacket(p);
      case BOT:
        return botPacket(p);
    }
    const a = readAction(id, p);
    // Our attacks and skills, buffs on ourselves included.
    if (a && isAttack(a) && identity.isSelf(a.source)) activity();
  }

  function sent(id, p) {
    identity.sent(id, p);
    if (id === 0x35f) activity();
    else if (id === SONO_ACAO && readJson(p)?.acao === 'iniciar') chosenSleepAt = ctx.now();
  }

  const sockets = createSockets({
    received,
    sent,
    desync() {
      if (warned) return;
      warned = true;
      ctx.log(OUTDATED_TABLES);
    },
  });

  // ---- teleporting -------------------------------------------------------------
  function attempt(trigger) {
    inFlight = true;
    streak++;
    notify();
    Promise.resolve()
      .then(() => hostCtx.clickElement(BUTTON))
      .catch(() => 'failed')
      .then((result) => {
        if (disposed) return;
        inFlight = false;
        if (!['clicked', 'missing', 'disabled', 'failed'].includes(result)) result = 'failed';
        const t = ctx.now();
        lastAttemptAt = t;
        lastAction = { at: t, trigger, result };
        // 30 s after any attempt, doubling while attempts change nothing (no move, no map change).
        nextTryAt = t + Math.min(COOLDOWN_MS * 2 ** (Math.max(streak, 1) - 1), MAX_COOLDOWN_MS);
        if (result === 'clicked') lastClickAt = t;
        else if (!loggedStreak) {
          loggedStreak = true;
          ctx.log(`${FAILURE_NOTES[result]}, backing off`);
        }
        notify();
      });
  }

  function idleFor() {
    return lastActivity === null ? 0 : Math.max(0, ctx.now() - lastActivity);
  }

  // What status() and tick() both need.
  function situation() {
    const t = ctx.now();
    const inTown = isTown(identity.map);
    const idle = idleFor();
    const reason = inTown ? noLeaderReason() : null;
    const due = inTown && !reason && (asleep ? sleepPending : lastActivity !== null && idle >= idleMs());
    return { t, inTown, idle, reason, due, coolingDown: t < nextTryAt };
  }

  function view() {
    const { t, inTown, idle, reason, due, coolingDown } = situation();
    const map = identity.map;
    const since = lastClickAt !== null ? `. Teleported to the leader ${ago(t - lastClickAt)}` : '';
    let state;
    let note;
    if (!isActive() && !inFlight) {
      state = 'off';
      note = 'Off: switch on to teleport to the party leader when idle in a town';
    } else if (inFlight) {
      state = 'teleporting';
      note = 'Teleporting to the leader...';
    } else if (!map) {
      state = 'watching';
      note = 'Waiting to see which map we are on';
    } else if (!inTown) {
      state = 'watching';
      note = lastClickAt !== null ? `Teleported to the leader ${ago(t - lastClickAt)}` : `In ${map}, not a town`;
    } else if (reason) {
      state = 'no-leader';
      note = asleep ? `Asleep in town. ${reason}` : reason;
    } else if (due && coolingDown) {
      state = 'waiting';
      const wait = duration(nextTryAt - t);
      note =
        lastAction && lastAction.result !== 'clicked'
          ? `${FAILURE_NOTES[lastAction.result]}, retrying in ${wait}`
          : `Teleported to the leader ${ago(t - lastClickAt)}, retrying in ${wait}`;
    } else if (due) {
      state = 'idle';
      note = asleep ? 'Asleep in town, teleporting to the leader' : `Idle in ${map} for ${duration(idle)}, teleporting to the leader`;
    } else if (asleep) {
      state = 'watching';
      note = sleepPending ? 'Asleep in town' : 'Asleep in town, already tried the teleport (or the sleep was chosen)';
    } else {
      state = 'watching';
      note = `In ${map}, still ${duration(idleMs() - idle)}${since}`;
    }
    return { state, note, inTown, idleSec: Math.floor(idle / 1000), lastAction: lastAction && { ...lastAction } };
  }

  // Tell the host when what status() shows has changed.
  function notify() {
    if (disposed) return;
    const v = view();
    const key = `${v.state}|${v.note}|${v.inTown}|${v.lastAction && v.lastAction.at}`;
    if (key === lastKey) return;
    lastKey = key;
    ctx.changed();
  }

  return {
    onFrame(socketId, direction, bytes) {
      if (disposed) return;
      try {
        sockets.frame(socketId, direction, bytes);
      } catch {}
    },

    onSocketClosed(socketId) {
      sockets.close(socketId);
    },

    // A reload goes back to the login screen: forget the map, party and timer until the game says where we are again.
    onPageReload() {
      sockets.clear();
      identity.map = null;
      party.clear();
      lastActivity = null;
      asleep = false;
      sleepPending = false;
      notify();
    },

    tick() {
      if (disposed) return;
      try {
        const { due, coolingDown } = situation();
        if (due && !inFlight && !coolingDown && isActive()) {
          if (asleep) sleepPending = false; // one attempt per sleep
          attempt(asleep ? 'sleep' : 'idle');
        }
        notify();
      } catch {}
    },

    status() {
      try {
        return view();
      } catch {
        return { state: 'watching', note: 'Waiting to see which map we are on', inTown: false, idleSec: 0, lastAction: null };
      }
    },

    // 'test': teleport now, whatever the timer says (the leader must still be on another map).
    action(name) {
      if (disposed || name !== 'test' || !isActive()) return;
      try {
        if (inFlight) return;
        const reason = noLeaderReason();
        if (reason) {
          ctx.log(`Test: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`);
          return;
        }
        attempt('test');
      } catch {}
    },

    dispose() {
      disposed = true;
      inFlight = false;
      sockets.clear();
    },
  };
}

module.exports = {
  id: 'ro-anti-idle',
  name: 'Anti-idle',
  matches: matchesGame,
  needs: { websocket: true, page: true },
  ui: { toggle: 'Anti-idle' },
  defaults: DEFAULTS,
  create,
};
