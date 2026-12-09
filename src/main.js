// Mosaic: several sites side by side in one window, each panel with its own address and its own isolated login.
const { app, BrowserWindow, Menu, ipcMain, dialog, screen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { computeLayout } = require('./layout');
const S = require('./state');
const { restoreBounds } = require('./window-state');
const { createGameView } = require('./game-view');
const { sameSite } = require('./game-rules');
const { createPluginHost } = require('./plugins/host');
const PLUGINS = require('./plugins');
const { describeCatalog } = require('./plugins/catalog');

const DEFAULT_SIZE = { width: 1400, height: 900 };
// The window and taskbar icon (made by scripts/make-icon.py). Windows wants the .ico for crisp small sizes.
const ICON = path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const HIDE_VIEW_STATUSES = new Set(['failed', 'crashed']);
const PLUGIN_PUSH_MS = 300; // at most this often after a plugin reports a change
const PLUGIN_TICK_MS = 1000; // live numbers (like DPS over the last seconds) move even without new events
const MAX_ACTION_NAME = 40;

const APP_NAME = 'Mosaic';
const OLD_DATA_FOLDER = 'ro-multi'; // the app was called RO Multi; its saved logins and windows move over once

// Test runs point this at a scratch folder so they never touch the real saved windows.
if (process.env.MOSAIC_DATA) {
  app.setPath('userData', path.resolve(process.env.MOSAIC_DATA));
  // In test runs, print crashes and exit instead of showing an error window on the desktop.
  process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error && error.stack ? error.stack : error);
    app.exit(1);
  });
}

// Before the single-instance lock, which lives in the data folder.
function moveOldData() {
  const oldFolder = path.join(app.getPath('appData'), OLD_DATA_FOLDER);
  const newFolder = app.getPath('userData');
  if (oldFolder === newFolder || !fs.existsSync(oldFolder) || fs.existsSync(newFolder)) return;
  try {
    fs.renameSync(oldFolder, newFolder);
  } catch {
    // Most likely the old app is still open and holds its files: keep using the old folder so nothing is lost.
    app.setPath('userData', oldFolder);
  }
}

if (!process.env.MOSAIC_DATA) moveOldData();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  let win = null;
  let state = S.defaultState();
  let stateFile = '';
  const views = new Map();
  const hosts = new Map(); // account id -> plugin host for that panel
  const status = {};
  let sideKey = '';
  let tab = 'windows'; // 'windows' shows the panels; 'plugins' hides them so the Plugins page underneath is visible
  let pushTimer = null;
  let pluginTicker = null;

  const save = () => S.saveState(stateFile, state);

  // A window's plugin choices, with the app-wide on/off from the Plugins tab taking over "enabled" once it is set.
  function pluginChoices(id, pluginId) {
    const choices = S.pluginOptions(state, id, pluginId);
    const enabled = S.pluginEnabled(state, pluginId);
    return typeof enabled === 'boolean' ? { ...choices, enabled } : choices;
  }

  // What the Plugins tab shows for a plugin's switch: the saved choice, else the plugin's default.
  const pluginOn = (plugin) => S.pluginEnabled(state, plugin.id) ?? plugin.enabledByDefault !== false;

  // Accounts whose panel shows a plugin's side panel: the plugin must be running on the current page and opened by the player.
  function sideIds() {
    return state.accounts
      .filter((account) => {
        const host = hosts.get(account.id);
        if (!host) return false;
        return host.snapshot().some((p) => p.ui.panel && p.running && S.pluginOptions(state, account.id, p.id).open === true);
      })
      .map((a) => a.id);
  }

  function pluginSnapshots() {
    const out = {};
    for (const [id, host] of hosts) out[id] = host.snapshot();
    return out;
  }

  function pushPlugins() {
    clearTimeout(pushTimer);
    pushTimer = null;
    if (!win || win.isDestroyed()) return;
    // A plugin starting or stopping (the page changed) can open or close a side panel.
    if (sideIds().join() !== sideKey) return sync({ persist: false });
    win.webContents.send('ui:plugins', pluginSnapshots());
  }

  const schedulePush = () => {
    if (!pushTimer) pushTimer = setTimeout(pushPlugins, PLUGIN_PUSH_MS);
  };

  function sync({ persist = true } = {}) {
    if (!win || win.isDestroyed()) return;
    const { width, height } = win.getContentBounds();
    const sides = sideIds();
    sideKey = sides.join();
    const layout = computeLayout({ width, height, ids: state.accounts.map((a) => a.id), enlargedId: state.enlargedId, sideIds: sides });
    // A new view reports "loading" while it is still being created, before it is registered: skip it until then.
    for (const panel of layout.panels) {
      const view = views.get(panel.id);
      if (!view) continue;
      view.setBounds(panel.game);
      view.setVisible(tab === 'windows' && !HIDE_VIEW_STATUSES.has(status[panel.id]));
    }
    for (const id of layout.hidden) {
      const view = views.get(id);
      if (view) view.setVisible(false);
    }
    if (persist) save();
    win.webContents.send('ui:state', {
      accounts: state.accounts,
      layout,
      status,
      enlargedId: state.enlargedId,
      canAdd: state.accounts.length < S.MAX_ACCOUNTS,
      plugins: pluginSnapshots(),
      tab,
      catalog: describeCatalog(PLUGINS, state.accounts, pluginOn),
    });
  }

  function onStatus(id, value) {
    status[id] = value;
    sync({ persist: false });
  }

  function ensureViews() {
    for (const account of state.accounts) {
      if (views.has(account.id)) continue;
      const view = createGameView({ account, parent: win, onStatus });
      win.contentView.addChildView(view);
      views.set(account.id, view);
      hosts.set(
        account.id,
        createPluginHost({
          contents: view.webContents,
          plugins: PLUGINS,
          options: (pluginId) => pluginChoices(account.id, pluginId),
          onChange: schedulePush,
          // Plugin messages are short diagnostics; they never carry page contents.
          log: (msg) => console.log(`[${account.label}] ${msg}`),
        }),
      );
    }
    for (const [id, view] of views) {
      if (state.accounts.some((a) => a.id === id)) continue;
      hosts.get(id)?.dispose();
      hosts.delete(id);
      win.contentView.removeChildView(view);
      view.webContents.close();
      views.delete(id);
      delete status[id];
    }
  }

  // Only the app's own UI page may call these, and every argument is type-checked.
  function handle(channel, types, fn) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!win || event.sender !== win.webContents) return null;
      if (args.length !== types.length || args.some((arg, i) => typeof arg !== types[i])) return null;
      return fn(...args);
    });
  }

  const findAccount = (id) => state.accounts.find((a) => a.id === id);

  handle('ui:add', [], () => {
    const result = S.addAccount(state);
    if (!result.account) return false;
    state = result.state;
    ensureViews();
    sync();
    return true;
  });

  handle('ui:rename', ['string', 'string'], (id, label) => {
    const result = S.renameAccount(state, id, label);
    if (!result.ok) return false;
    state = result.state;
    sync();
    return true;
  });

  handle('ui:remove', ['string'], async (id) => {
    const account = findAccount(id);
    if (!account) return false;
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Remove window',
      message: `Remove ${account.label}? Its saved login will be deleted.`,
      buttons: ['Remove', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return false;
    state = S.removeAccount(state, id).state;
    ensureViews();
    sync();
    const ses = session.fromPartition(account.partition);
    await ses.clearStorageData();
    await ses.clearCache();
    return true;
  });

  // Changes a window's address: saved at once, and the panel goes there.
  handle('ui:set-url', ['string', 'string'], (id, input) => {
    const result = S.setAccountUrl(state, id, input);
    if (!result.ok) return false;
    state = result.state;
    sync();
    views.get(id)?.webContents.loadURL(result.url).catch(() => {});
    return true;
  });

  handle('ui:set-tab', ['string'], (value) => {
    if (value !== 'windows' && value !== 'plugins') return false;
    tab = value;
    sync({ persist: false });
    return true;
  });

  handle('ui:toggle-enlarge', ['string'], (id) => {
    if (!findAccount(id)) return false;
    state = { ...state, enlargedId: state.enlargedId === id ? null : id };
    sync();
    return true;
  });

  const findPlugin = (pluginId) => PLUGINS.find((p) => p.id === pluginId);

  // A plugin's on/off switch in the panel bar, for one account. The plugin keeps running either way and checks it before acting.
  handle('ui:plugin-active', ['string', 'string', 'boolean'], (id, pluginId, active) => {
    const plugin = findPlugin(pluginId);
    if (!hosts.has(id) || !plugin || !(plugin.ui && plugin.ui.toggle)) return false;
    const result = S.setPluginOptions(state, id, pluginId, { active });
    if (!result.ok) return false;
    state = result.state;
    sync();
    return true;
  });

  // Shows or hides a plugin's side panel for one account.
  handle('ui:plugin-open', ['string', 'string', 'boolean'], (id, pluginId, open) => {
    const plugin = findPlugin(pluginId);
    if (!hosts.has(id) || !plugin || !(plugin.ui && plugin.ui.panel)) return false;
    const result = S.setPluginOptions(state, id, pluginId, { open });
    if (!result.ok) return false;
    state = result.state;
    sync();
    return true;
  });

  // The Plugins tab's switch: turns a plugin on or off in every window at once, saved for next time.
  handle('ui:plugin-enabled', ['string', 'boolean'], (pluginId, enabled) => {
    if (!findPlugin(pluginId)) return false;
    const result = S.setPluginEnabled(state, pluginId, enabled);
    if (!result.ok) return false;
    state = result.state;
    for (const host of hosts.values()) host.refresh();
    sync();
    return true;
  });

  handle('ui:plugin-action', ['string', 'string', 'string'], (id, pluginId, name) => {
    const host = hosts.get(id);
    if (!host || !findPlugin(pluginId) || !name || name.length > MAX_ACTION_NAME) return false;
    return host.action(pluginId, name);
  });

  handle('ui:reload', ['string'], (id) => {
    const view = views.get(id);
    const account = findAccount(id);
    if (!view || !account) return false;
    // Reload brings a panel back to its own address if it ended up on another site (or never loaded).
    if (sameSite(view.webContents.getURL(), account.url)) view.webContents.reload();
    else view.webContents.loadURL(account.url).catch(() => {});
    return true;
  });

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(() => {
    // No app menu: Alt is a Ragnarok hotkey and must not pop a menu bar, and Ctrl+W must not close everything.
    Menu.setApplicationMenu(null);
    stateFile = path.join(app.getPath('userData'), 'state.json');
    state = S.loadState(stateFile);
    const bounds = restoreBounds(state.window, screen.getAllDisplays(), DEFAULT_SIZE);

    win = new BrowserWindow({
      ...bounds,
      minWidth: 640,
      minHeight: 480,
      title: APP_NAME,
      icon: ICON,
      backgroundColor: '#111318',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload-ui.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    if (state.window && state.window.maximized) win.maximize();

    // Window position is remembered as it changes, so every way of closing the app keeps it.
    let saveTimer = null;
    const rememberWindow = () => {
      if (!win || win.isDestroyed()) return;
      state = { ...state, window: { ...win.getNormalBounds(), maximized: win.isMaximized() } };
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 1000);
    };
    win.on('resize', () => {
      rememberWindow();
      sync({ persist: false });
    });
    for (const event of ['move', 'maximize', 'unmaximize']) win.on(event, rememberWindow);
    win.on('close', () => {
      rememberWindow();
      clearTimeout(saveTimer);
      save();
    });
    win.on('closed', () => {
      win = null;
      clearInterval(pluginTicker);
      clearTimeout(pushTimer);
      for (const host of hosts.values()) host.dispose();
      hosts.clear();
      clearTimeout(saveTimer);
      save();
    });

    win.webContents.on('did-finish-load', () => sync({ persist: false }));
    win.once('ready-to-show', () => {
      win.show();
      rememberWindow();
    });
    win.loadFile(path.join(__dirname, 'ui', 'index.html'));
    ensureViews();
    pluginTicker = setInterval(() => {
      for (const host of hosts.values()) host.tick();
      if ([...hosts.values()].some((host) => host.snapshot().some((p) => p.running))) schedulePush();
    }, PLUGIN_TICK_MS);
  }).catch(failStartup);
}

// A startup problem (for example an unreadable state.json) must not leave a hidden process holding the lock.
function failStartup(error) {
  const detail = error && error.message ? error.message : String(error);
  if (process.env.MOSAIC_DATA) {
    console.error(`${APP_NAME} could not start:`, detail);
  } else {
    dialog.showErrorBox(`${APP_NAME} could not start`, `${detail}\n\nSaved data folder: ${app.getPath('userData')}`);
  }
  app.exit(1);
}
