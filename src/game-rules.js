// Rules for site panels that do not need Electron, so they can be unit-tested.
// Where a window starts when it has no address of its own (windows saved before addresses existed).
const DEFAULT_URL = 'https://play.roclassicidle.com.br/';
const MAX_URL = 2048;
const CANCELLED_NAVIGATION = -3;

function isAllowedUrl(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

// Turns what the player typed into a window's address: "example.com" becomes "https://example.com/".
// Returns null for anything that is not an https page.
function normalizeUrl(input) {
  const text = String(input ?? '').trim();
  if (!text || text.length > MAX_URL || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : 'https://' + text;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

// True when both addresses are on the same site (scheme, host and port).
function sameSite(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

function gamePreferences(partition) {
  return { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false };
}

function statusFromEvent(event, errorCode) {
  switch (event) {
    case 'start':
      return 'loading';
    case 'loaded':
      return 'ok';
    case 'failed':
      return errorCode === CANCELLED_NAVIGATION ? null : 'failed';
    case 'crashed':
      return 'crashed';
    default:
      return null;
  }
}

module.exports = { DEFAULT_URL, MAX_URL, isAllowedUrl, normalizeUrl, sameSite, gamePreferences, statusFromEvent };
