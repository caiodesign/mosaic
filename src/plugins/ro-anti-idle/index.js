// Anti-idle: the server puts a character to sleep after 30 minutes standing still in a town.
// When ours has been idle in a town for `idleMinutes`, leave town: press the game's "teleport to the
// party leader" button when the leader is online on another map, otherwise go back to the last
// hunting map (the last non-town map we were on) through the hunting-maps window (see step() below).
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
const LEADER_BUTTON = 'button.ph-ir-ao-lider';
// The hunting-maps window, checked in Online.js:
//   button.hb-cacar        on the HUD, toggles .hm-window (.is-open) and asks the server for the map catalog
//   input.hm-search        onSearchInput: filters the list by map, monster or drop and leaves the regions step
//   .hm-card-go[data-mapa] a map card's travel button (none on the current map's card or on locked maps);
//                          the click calls sendTravel (CZ_RAGIDLE_VIAJAR), which also closes the window
//   button.hm-voltar-caca  drawn by renderVoltarACacar for the catalog's voltarPara (the server's own last
//                          hunting map), never drawn without one
const WINDOW_BUTTON = 'button.hb-cacar';
const WINDOW_OPEN = '.hm-window.is-open';
const SEARCH = 'input.hm-search';
const SERVER_HUNT_BUTTON = 'button.hm-voltar-caca';
const cardGo = (map) => `.hm-card-go[data-mapa="${map}"]`;
const SAFE_MAP = /^[a-z0-9_@-]{1,32}$/i; // map ids from packets go into a selector only if they look like this
const TRIP_TICKS = 8; // ticks a trip may spend waiting for the window, the search box and the card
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

// Words for the notes, by target; hunt notes name the map when we know it (map ids are not people's names).
function words(target, map) {
  if (target === 'leader') {
    return {
      doing: 'teleporting to the leader',
      then: 'teleport to the leader',
      busy: 'Teleporting to the leader...',
      done: 'Teleported to the leader',
      missing: 'Teleport button not found',
      disabled: 'Teleport button is disabled',
      failed: 'Teleport did not work',
    };
  }
  const where = map || 'the last hunting map';
  return {
    doing: `going back to ${where}`,
    then: `back to ${where}`,
    busy: `Going back to ${where}...`,
    done: map ? `Went back to ${map}` : 'Went back to hunting',
    missing: map ? `Could not find the way back to ${map}` : 'No hunting map to go back to',
    disabled: map ? `Travel to ${map} is not available` : 'The hunting maps button is disabled',
    failed: 'Going back to hunting did not work',
  };
}
const CLICK_RESULTS = ['clicked', 'missing', 'disabled', 'failed'];
const CHECK_RESULTS = ['present', 'missing', 'disabled', 'failed'];
const TYPE_RESULTS = ['typed', 'missing', 'disabled', 'failed'];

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
  let trip = null; // the attempt in progress: { trigger, target, map, step, ticks, busy }
  let lastAction = null; // { at, trigger: 'idle' | 'sleep' | 'test', target: 'leader' | 'hunt', result }
  let lastActionMap = null; // the hunting map lastAction aimed at, for its note
  let lastSuccess = null; // { at, target, map }
  let huntMap = null; // the last map we were on that is not a town; kept across reloads
  let huntChar = null; // the character huntMap belongs to
  let huntBefore = null; // the hunting map before huntMap, in case huntMap turns out to be a town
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

  identity.on('enterWorld', () => {
    party.clear();
    // Another character's hunting map is not ours.
    if (huntChar !== null && identity.charId !== huntChar) huntMap = huntBefore = null;
    huntChar = identity.charId;
  });
  identity.on('map', (map) => {
    asleep = false;
    sleepPending = false;
    trip = null; // a trip in progress worked, or something else moved us
    if (map && !isTown(map) && map !== huntMap) {
      huntBefore = huntMap;
      huntMap = map;
    }
    activity();
  });

  // The hunting map, if it is safe to put in a selector.
  const knownHuntMap = () => (huntMap && SAFE_MAP.test(huntMap) ? huntMap : null);

  // 'leader' when the party leader is online on another map, else 'hunt' (we lead, no party, the
  // leader is offline, on our map or somewhere unknown).
  function target() {
    const leader = party.size ? party.leader() : null;
    const elsewhere = leader && leader.aid !== identity.accountId && leader.online && leader.map && identity.map && leader.map !== identity.map;
    return elsewhere ? 'leader' : 'hunt';
  }

  // The server's verdict on a map. A "hunting map" that turns out to be a town is not one.
  function learnTown(map, town) {
    townVerdicts.set(map, town);
    if (town && huntMap === map) {
      huntMap = huntBefore;
      huntBefore = null;
    }
  }

  function sleepPacket(p) {
    const s = readJson(p);
    if (!s || s.recusa) return;
    if (s.dormindo === true) {
      const chosen = chosenSleepAt !== null && ctx.now() - chosenSleepAt < CHOSEN_SLEEP_MS;
      if (s.cidade === true && identity.map) learnTown(identity.map, true);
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
    learnTown(mapName(c.mapa.toLowerCase()), c.ehCidade);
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

  // ---- leaving town ------------------------------------------------------------
  // One attempt is a trip of page calls, at most one in flight, one step per tick:
  //   leader: click the teleport button.
  //   hunt:   'open'    if the window is not open already, click Cacar: anything but clicked ends the trip
  //           'search'  (map known) type the map id into the search box; missing: retry next tick
  //           'go'      click that exact map's travel button; missing: retry, disabled ends, clicked ends
  //           'server'  (map unknown) click the server's Voltar a cacar button; clicked ends, else retry
  //           'check'   out of ticks: if the window is open, 'close' it with Cacar; the trip ends as missing
  function attempt(trigger) {
    streak++;
    const where = target();
    trip = { trigger, target: where, map: where === 'hunt' ? knownHuntMap() : null, step: 'open', ticks: 0, busy: false };
    step();
  }

  // One page call for the current trip; a late answer for a cancelled trip is ignored.
  function call(kind, args, valid, handle) {
    const mine = trip;
    mine.busy = true;
    Promise.resolve()
      .then(() => hostCtx[kind](...args))
      .catch(() => 'failed')
      .then((result) => {
        if (disposed || trip !== mine) return;
        mine.busy = false;
        handle(valid.includes(result) ? result : 'failed');
      });
  }
  const click = (selector, handle) => call('clickElement', [selector], CLICK_RESULTS, handle);
  const check = (selector, handle) => call('checkElement', [selector], CHECK_RESULTS, handle);
  const type = (selector, text, handle) => call('typeInto', [selector, text], TYPE_RESULTS, handle);

  // Search, card and server-button ticks share one budget; when it runs out, give up.
  function spend() {
    if (trip && ++trip.ticks >= TRIP_TICKS) trip.step = 'check';
  }

  function step() {
    if (!trip || trip.busy) return;
    if (trip.target === 'leader') return click(LEADER_BUTTON, finish);
    const map = trip.map;
    const afterOpen = map ? 'search' : 'server';
    switch (trip.step) {
      case 'open':
        // The check and the click both belong to the first tick.
        return check(WINDOW_OPEN, (open) => {
          if (open === 'present') return (trip.step = afterOpen);
          click(WINDOW_BUTTON, (r) => (r === 'clicked' ? (trip.step = afterOpen) : finish(r)));
        });
      case 'search':
        return type(SEARCH, map, (r) => {
          if (r !== 'typed' && r !== 'missing') return finish(r);
          if (r === 'typed') trip.step = 'go';
          spend(); // missing: the window or the catalog is still loading
        });
      case 'go':
        return click(cardGo(map), (r) => {
          if (r === 'missing') spend(); // the list is still re-rendering
          else finish(r);
        });
      case 'server':
        return click(SERVER_HUNT_BUTTON, (r) => (r === 'clicked' ? finish(r) : spend()));
      case 'check':
        return check(WINDOW_OPEN, (r) => (r === 'present' ? (trip.step = 'close') : finish('missing')));
      case 'close':
        return click(WINDOW_BUTTON, () => finish('missing'));
    }
  }

  function finish(result) {
    const { trigger, target: where, map } = trip;
    trip = null;
    const t = ctx.now();
    lastAttemptAt = t;
    lastAction = { at: t, trigger, target: where, result };
    lastActionMap = map;
    // 30 s after any attempt, doubling while attempts change nothing (no move, no map change).
    nextTryAt = t + Math.min(COOLDOWN_MS * 2 ** (Math.max(streak, 1) - 1), MAX_COOLDOWN_MS);
    if (result === 'clicked') lastSuccess = { at: t, target: where, map };
    else if (!loggedStreak) {
      loggedStreak = true;
      ctx.log(`${words(where, map)[result]}, backing off`);
    }
    notify();
  }

  function idleFor() {
    return lastActivity === null ? 0 : Math.max(0, ctx.now() - lastActivity);
  }

  // What status() and tick() both need.
  function situation() {
    const t = ctx.now();
    const inTown = isTown(identity.map);
    const idle = idleFor();
    const known = identity.accountId !== null;
    const due = inTown && known && (asleep ? sleepPending : lastActivity !== null && idle >= idleMs());
    return { t, inTown, idle, known, due, coolingDown: t < nextTryAt };
  }

  function view() {
    const { t, inTown, idle, known, due, coolingDown } = situation();
    const map = identity.map;
    const done = lastSuccess && `${words(lastSuccess.target, lastSuccess.map).done} ${ago(t - lastSuccess.at)}`;
    const where = target();
    const next = words(where, where === 'hunt' ? knownHuntMap() : null);
    let state = 'watching';
    let note;
    if (trip) {
      state = 'teleporting';
      note = words(trip.target, trip.map).busy;
    } else if (!isActive()) {
      state = 'off';
      note = 'Off: switch on to leave town when idle (to the party leader or the last hunting map)';
    } else if (!map) {
      note = 'Waiting to see which map we are on';
    } else if (!inTown) {
      note = done || `In ${map}, not a town`;
    } else if (!known) {
      note = 'Waiting for the login to know who we are';
    } else if (due && coolingDown) {
      state = 'waiting';
      const wait = duration(nextTryAt - t);
      const last = lastAction.result === 'clicked' ? done : words(lastAction.target, lastActionMap)[lastAction.result];
      note = `${last}, retrying in ${wait}`;
    } else if (due) {
      state = 'idle';
      note = asleep ? `Asleep in town, ${next.doing}` : `Idle in ${map} for ${duration(idle)}, ${next.doing}`;
    } else if (asleep) {
      note = sleepPending ? 'Asleep in town' : 'Asleep in town, already tried to leave (or the sleep was chosen)';
    } else {
      note = `In ${map}, still ${duration(idleMs() - idle)}, then ${next.then}${done ? `. ${done}` : ''}`;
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
      trip = null;
      notify();
    },

    tick() {
      if (disposed) return;
      try {
        if (trip && !isActive()) trip = null; // switched off mid-trip: stop where we are
        if (trip) step();
        else {
          const { due, coolingDown } = situation();
          if (due && !coolingDown && isActive()) {
            if (asleep) sleepPending = false; // one attempt per sleep
            attempt(asleep ? 'sleep' : 'idle');
          }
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

    // 'test': leave town now, whatever the timer and the map say (the login must be known).
    action(name) {
      if (disposed || name !== 'test' || !isActive()) return;
      try {
        if (trip) return;
        if (identity.accountId === null) {
          ctx.log('Test: waiting for the login to know who we are');
          return;
        }
        attempt('test');
        notify();
      } catch {}
    },

    dispose() {
      disposed = true;
      trip = null;
      sockets.clear();
    },
  };
}

module.exports = {
  id: 'ro-anti-idle',
  name: 'Anti-idle',
  description: 'Keeps the server from putting you to sleep in town: after 2 minutes idle in a town it teleports to your party leader or goes back to your last hunting map.',
  matches: matchesGame,
  needs: { websocket: true, page: true },
  ui: { toggle: 'Anti-idle' },
  defaults: DEFAULTS,
  create,
};
