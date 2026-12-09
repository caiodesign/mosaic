// Saved app state: the window list (each with its own login storage and address), which panel is enlarged, and the
// app window position. Internally a panel is still called an "account". Every function returns new objects and leaves
// its input untouched.
const crypto = require('node:crypto');
const fs = require('node:fs');
const { DEFAULT_URL, normalizeUrl } = require('./game-rules');

const MAX_ACCOUNTS = 4;
const MAX_LABEL = 30;

function defaultState() {
  return { version: 1, accounts: [], enlargedId: null, window: null, plugins: {} };
}

function isValid(data) {
  return Boolean(data) && typeof data === 'object' && Array.isArray(data.accounts);
}

function loadState(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return defaultState();
    throw error;
  }
  try {
    const data = JSON.parse(text);
    if (isValid(data)) {
      const plugins = data.plugins && typeof data.plugins === 'object' && !Array.isArray(data.plugins) ? data.plugins : {};
      return withUrls({ ...defaultState(), ...data, plugins });
    }
  } catch {
    // Falls through to keeping the bad file aside.
  }
  fs.renameSync(file, file + '.bad');
  return defaultState();
}

function saveState(file, state) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(state, null, 2));
  fs.renameSync(temp, file);
}

// Windows saved before each had its own address (or with a broken one) open the default site.
function withUrls(state) {
  const accounts = state.accounts.map((a) => {
    const url = normalizeUrl(a && a.url);
    return url && url === a.url ? a : { ...a, url: url || DEFAULT_URL };
  });
  return { ...state, accounts };
}

// A new window opens the same site as the last one added, so adding a second login for a site takes one click.
function addAccount(state) {
  if (state.accounts.length >= MAX_ACCOUNTS) return { state, account: null };
  const id = 'acc-' + crypto.randomBytes(4).toString('hex');
  const last = state.accounts[state.accounts.length - 1];
  const url = (last && normalizeUrl(last.url)) || DEFAULT_URL;
  const account = { id, label: 'Window ' + (state.accounts.length + 1), partition: 'persist:' + id, url };
  return { state: { ...state, accounts: [...state.accounts, account] }, account };
}

function setAccountUrl(state, id, input) {
  const url = normalizeUrl(input);
  if (!url || !state.accounts.some((a) => a.id === id)) return { state, ok: false, url: null };
  const accounts = state.accounts.map((a) => (a.id === id ? { ...a, url } : a));
  return { state: { ...state, accounts }, ok: true, url };
}

function renameAccount(state, id, label) {
  const clean = String(label ?? '').trim().slice(0, MAX_LABEL);
  if (!clean || !state.accounts.some((a) => a.id === id)) return { state, ok: false };
  const accounts = state.accounts.map((a) => (a.id === id ? { ...a, label: clean } : a));
  return { state: { ...state, accounts }, ok: true };
}

function removeAccount(state, id) {
  const removed = state.accounts.find((a) => a.id === id) || null;
  if (!removed) return { state, removed: null };
  return {
    state: {
      ...state,
      accounts: state.accounts.filter((a) => a.id !== id),
      enlargedId: state.enlargedId === id ? null : state.enlargedId,
    },
    removed,
  };
}

// Per-account plugin choices, booleans only: enabled (runs at all), active (its bar switch), open (its side panel).
const PLUGIN_KEYS = ['enabled', 'active', 'open'];

function pluginOptions(state, id, pluginId) {
  const account = state.accounts.find((a) => a.id === id);
  const saved = account && account.plugins && account.plugins[pluginId];
  return saved && typeof saved === 'object' ? saved : {};
}

function setPluginOptions(state, id, pluginId, patch) {
  if (!state.accounts.some((a) => a.id === id)) return { state, ok: false };
  const clean = {};
  for (const key of PLUGIN_KEYS) if (typeof (patch || {})[key] === 'boolean') clean[key] = patch[key];
  if (!Object.keys(clean).length) return { state, ok: false };
  const accounts = state.accounts.map((a) => {
    if (a.id !== id) return a;
    const plugins = a.plugins && typeof a.plugins === 'object' ? a.plugins : {};
    return { ...a, plugins: { ...plugins, [pluginId]: { ...pluginOptions(state, id, pluginId), ...clean } } };
  });
  return { state: { ...state, accounts }, ok: true };
}

// App-wide on/off per plugin, set on the Plugins tab. undefined until the player chooses: the plugin's default applies.
function pluginEnabled(state, pluginId) {
  const saved = state.plugins && state.plugins[pluginId];
  return saved && typeof saved.enabled === 'boolean' ? saved.enabled : undefined;
}

function setPluginEnabled(state, pluginId, enabled) {
  if (typeof pluginId !== 'string' || !pluginId || typeof enabled !== 'boolean') return { state, ok: false };
  const plugins = state.plugins && typeof state.plugins === 'object' ? state.plugins : {};
  return { state: { ...state, plugins: { ...plugins, [pluginId]: { ...(plugins[pluginId] || {}), enabled } } }, ok: true };
}

module.exports = {
  defaultState, loadState, saveState, addAccount, renameAccount, setAccountUrl, removeAccount, pluginOptions, setPluginOptions,
  pluginEnabled, setPluginEnabled,
  MAX_ACCOUNTS, MAX_LABEL,
};
