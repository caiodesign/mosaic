// Rules for game panels that do not need Electron, so they can be unit-tested.
const GAME_URL = 'https://play.roclassicidle.com.br/';
const CANCELLED_NAVIGATION = -3;

function isAllowedUrl(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function isGameUrl(url) {
  try {
    return new URL(url).origin === new URL(GAME_URL).origin;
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

module.exports = { GAME_URL, isAllowedUrl, isGameUrl, gamePreferences, statusFromEvent };
