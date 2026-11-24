// One isolated, locked-down game panel per account. Never logs URLs: login redirects can carry tokens.
const { WebContentsView, session } = require('electron');
const { GAME_URL, isAllowedUrl, gamePreferences, statusFromEvent } = require('./game-rules');

const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);
const lockedSessions = new WeakSet();

function lockSession(partition) {
  const ses = session.fromPartition(partition);
  if (lockedSessions.has(ses)) return;
  ses.setPermissionRequestHandler((_contents, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
  lockedSessions.add(ses);
}

// Applies the navigation and popup rules to a game page or one of its login popups.
function guard(contents, account, parent) {
  contents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedUrl(url)) return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        parent,
        width: 560,
        height: 760,
        autoHideMenuBar: true,
        title: `${account.label} login`,
        webPreferences: gamePreferences(account.partition),
      },
    };
  });
  contents.on('did-create-window', (child) => guard(child.webContents, account, parent));
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedUrl(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAllowedUrl(url)) event.preventDefault();
  });
}

function createGameView({ account, parent, onStatus }) {
  lockSession(account.partition);
  const view = new WebContentsView({ webPreferences: gamePreferences(account.partition) });
  const contents = view.webContents;
  let failedSinceStart = false;

  const report = (event, code) => {
    const status = statusFromEvent(event, code);
    if (status) onStatus(account.id, status);
  };

  guard(contents, account, parent);
  contents.on('did-start-loading', () => {
    failedSinceStart = false;
    report('start');
  });
  contents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (!isMainFrame) return;
    const status = statusFromEvent('failed', code);
    if (status) failedSinceStart = true;
    report('failed', code);
  });
  contents.on('did-finish-load', () => {
    if (!failedSinceStart) report('loaded');
  });
  contents.on('render-process-gone', () => report('crashed'));

  contents.loadURL(GAME_URL).catch(() => {
    // did-fail-load already reported the failure.
  });
  return view;
}

module.exports = { createGameView };
