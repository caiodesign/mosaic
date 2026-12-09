// Bits every Ragnarok Classic Idle plugin needs: the page check and a ctx that never throws.

const ORIGIN = 'https://play.roclassicidle.com.br';

function matchesGame(url) {
  try {
    return new URL(url).origin === ORIGIN;
  } catch {
    return false;
  }
}

// Wraps the host's ctx so a failing host call can't break packet handling.
// settings() falls back to `defaults`; now() lets its error through (nothing sensible to return).
function safeContext(ctx, defaults) {
  const quiet = (fn) => (...args) => {
    try {
      return fn(...args);
    } catch {
      return undefined;
    }
  };
  return {
    now: () => ctx.now(),
    settings: () => {
      try {
        return { ...defaults, ...ctx.settings() };
      } catch {
        return { ...defaults };
      }
    },
    changed: quiet(() => ctx.changed()),
    log: quiet((msg) => ctx.log(msg)),
  };
}

const OUTDATED_TABLES = 'unknown packets, tables may be outdated (node scripts/gen-ro-tables.mjs)';

module.exports = { ORIGIN, matchesGame, safeContext, OUTDATED_TABLES };
