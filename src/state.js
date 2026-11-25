// Saved app state: the account list, which panel is enlarged, and the window position.
// Every function returns new objects and leaves its input untouched.
const crypto = require('node:crypto');
const fs = require('node:fs');

const MAX_ACCOUNTS = 4;
const MAX_LABEL = 30;

function defaultState() {
  return { version: 1, accounts: [], enlargedId: null, window: null };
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
    if (isValid(data)) return { ...defaultState(), ...data };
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

function addAccount(state) {
  if (state.accounts.length >= MAX_ACCOUNTS) return { state, account: null };
  const id = 'acc-' + crypto.randomBytes(4).toString('hex');
  const account = { id, label: 'Account ' + (state.accounts.length + 1), partition: 'persist:' + id };
  return { state: { ...state, accounts: [...state.accounts, account] }, account };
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

module.exports = {
  defaultState, loadState, saveState, addAccount, renameAccount, removeAccount, pluginOptions, setPluginOptions, MAX_ACCOUNTS, MAX_LABEL,
};
