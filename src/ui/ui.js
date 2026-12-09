// Draws the top bar, each panel's bar, failure messages and empty slots. Labels always go through textContent.
const panels = document.getElementById('panels');
const addButton = document.getElementById('add');
const firstRun = document.getElementById('first-run');
const pluginsPage = document.getElementById('plugins-page');
const tabButtons = [...document.querySelectorAll('#tabs .tab')];
const FAILED_TEXT = "Couldn't load this page. Check the address and your internet, then press Reload.";

let current = null;
let plugins = {}; // account id -> plugins for its current page, refreshed about once a second
let editing = null; // { id, field: 'label' | 'url', value, invalid } while a label or address is being edited
let rendering = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function place(node, rect) {
  node.style.left = `${rect.x}px`;
  node.style.top = `${rect.y}px`;
  node.style.width = `${rect.width}px`;
  node.style.height = `${rect.height}px`;
}

function button(text, onClick) {
  const node = el('button', null, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

// "https://example.com/" shows as "example.com"; the full address is in the tooltip.
function shortUrl(url) {
  return String(url || '').replace(/^https:\/\//, '').replace(/\/$/, '');
}

const SAVE = {
  label: (id, value) => window.mosaic.rename(id, value),
  url: (id, value) => window.mosaic.setUrl(id, value),
};

function editor(account) {
  const { field } = editing;
  const input = el('input', `${field}-input${editing.invalid ? ' invalid' : ''}`);
  input.maxLength = field === 'label' ? 30 : 2048;
  input.spellcheck = false;
  input.value = editing.value;
  if (field === 'url') {
    input.placeholder = 'example.com';
    input.title = editing.invalid ? 'Only https addresses work. Enter to go, Esc to cancel.' : 'Enter to go, Esc to cancel';
  }
  input.addEventListener('input', () => {
    editing.value = input.value;
    if (editing.invalid) {
      editing.invalid = false;
      input.classList.remove('invalid');
    }
  });
  input.addEventListener('keydown', async (event) => {
    if (event.key === 'Escape') {
      editing = null;
      render();
    } else if (event.key === 'Enter') {
      const value = input.value;
      const ok = await SAVE[field](account.id, value);
      // A rejected address stays open and turns red so it can be fixed; a rejected label just goes back.
      if (!ok && field === 'url' && editing && editing.id === account.id) editing = { ...editing, value, invalid: true };
      else editing = null;
      render();
    }
  });
  input.addEventListener('blur', () => {
    if (rendering) return; // the input was only replaced by a redraw
    if (editing && editing.id === account.id && editing.field === field) {
      editing = null;
      render();
    }
  });
  requestAnimationFrame(() => {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  return input;
}

function panelBar(panel, account, status) {
  const bar = el('div', 'bar');
  place(bar, panel.bar);
  bar.append(el('span', `dot ${status || ''}`));

  const editingHere = editing && editing.id === account.id ? editing.field : null;
  if (editingHere === 'label') {
    bar.append(editor(account));
  } else {
    const label = el('span', 'label', account.label);
    label.title = 'Click to rename';
    label.addEventListener('click', () => {
      editing = { id: account.id, field: 'label', value: account.label };
      render();
    });
    bar.append(label);
  }

  if (editingHere === 'url') {
    bar.append(editor(account));
  } else {
    const address = el('span', 'url', shortUrl(account.url));
    address.title = `${account.url}
Click to change this window's address`;
    address.addEventListener('click', () => {
      editing = { id: account.id, field: 'url', value: account.url };
      render();
    });
    bar.append(address);
  }

  const slot = el('span', 'plugin-slot');
  slot.dataset.account = account.id;
  bar.append(slot);

  const enlarged = current.enlargedId === account.id;
  bar.append(
    button(enlarged ? 'Restore' : 'Enlarge', () => window.mosaic.toggleEnlarge(account.id)),
    button('Reload', () => window.mosaic.reload(account.id)),
    button('Remove', () => window.mosaic.remove(account.id)),
  );
  return bar;
}

const pluginOpen = (account, pluginId) => Boolean(account.plugins && account.plugins[pluginId] && account.plugins[pluginId].open);

// The bar's plugin buttons. Their text changes every second (live numbers), so each button is kept and updated
// in place: replacing it would drop a click whose press and release straddle a redraw.
function pluginControls(slot, account) {
  const items = [];
  for (const p of plugins[account.id] || []) {
    if (p.ui.toggle && p.running) {
      const note = p.status && typeof p.status.note === 'string' ? `: ${p.status.note}` : '';
      items.push({
        key: `${p.id}:toggle`,
        text: `${p.ui.toggle}: ${p.active ? 'on' : 'off'}`,
        on: p.active,
        title: `${p.name}${note}`,
        run: () => window.mosaic.setPluginActive(account.id, p.id, !p.active),
      });
    }
    if (p.ui.panel && p.running) {
      const view = window.pluginViews && window.pluginViews[p.id];
      const text = view && view.summary ? view.summary(p.status) : p.name;
      const open = pluginOpen(account, p.id);
      items.push({ key: `${p.id}:panel`, text, on: open, title: open ? `Hide the ${p.name}` : `Show the ${p.name}`, run: () => window.mosaic.setPluginOpen(account.id, p.id, !open) });
    }
  }
  const keys = items.map((item) => item.key).join();
  if (slot.dataset.keys !== keys) {
    slot.dataset.keys = keys;
    slot.replaceChildren(...items.map(() => button('', () => {})));
  }
  items.forEach((item, i) => {
    const node = slot.children[i];
    node.onclick = item.run;
    if (node.textContent !== item.text) node.textContent = item.text;
    if (node.title !== item.title) node.title = item.title;
    node.classList.toggle('on', item.on);
  });
}

function sidePanel(panel) {
  const box = el('div', 'side');
  box.dataset.account = panel.id;
  place(box, panel.side);
  return box;
}

function renderSide(box, account) {
  const p = (plugins[account.id] || []).find((item) => item.ui.panel && item.running && pluginOpen(account, item.id));
  const view = p && window.pluginViews && window.pluginViews[p.id];
  if (!view) {
    box.replaceChildren();
    delete box.dataset.plugin;
    return;
  }
  if (box.dataset.plugin !== p.id) {
    box.replaceChildren();
    box.dataset.plugin = p.id;
    box.dataset.ready = '';
  }
  view.render(p.status, box, (name) => window.mosaic.pluginAction(account.id, p.id, name), account.id);
}

function renderPlugins() {
  if (!current) return;
  for (const slot of panels.querySelectorAll('.plugin-slot')) {
    const account = current.accounts.find((a) => a.id === slot.dataset.account);
    if (account) pluginControls(slot, account);
  }
  for (const box of panels.querySelectorAll('.side')) {
    const account = current.accounts.find((a) => a.id === box.dataset.account);
    if (account) renderSide(box, account);
  }
}

function failureMessage(panel, account) {
  const box = el('div', 'message');
  place(box, panel.game);
  box.append(el('div', null, FAILED_TEXT), button('Reload', () => window.mosaic.reload(account.id)));
  return box;
}

function emptySlot(rect) {
  const box = el('div', 'slot');
  place(box, rect);
  box.append(el('div', null, 'Empty slot'));
  const add = button('+ Add window', () => window.mosaic.add());
  add.disabled = !current.canAdd;
  box.append(add);
  return box;
}

const CONTROL_TEXT = {
  switch: "While on, it still waits until you also switch it on in a window's panel bar.",
  panel: 'While on, its button in the panel bar opens the board.',
  none: 'While on, it runs on its own.',
};

function enableSwitch(p) {
  const node = button(p.enabled ? 'On' : 'Off', () => window.mosaic.setPluginEnabled(p.id, !p.enabled));
  node.className = `switch${p.enabled ? ' on' : ''}`;
  node.setAttribute('role', 'switch');
  node.setAttribute('aria-checked', String(p.enabled));
  node.title = p.enabled ? `Turn the ${p.name} off in every window` : `Turn the ${p.name} on in every window`;
  return node;
}

function pluginCard(group) {
  const card = el('article', 'plugin-card');
  card.append(el('h2', null, group.name), el('p', 'muted', group.description));

  const site = el('div', 'plugin-site');
  site.append(el('span', 'muted', 'Only used on '));
  site.append(el('code', null, group.site));
  site.append(el('span', 'muted', ` ${group.siteNote}. On any other address it stays off.`));
  card.append(site);

  const list = el('ul', 'plugin-list');
  for (const p of group.plugins) {
    const item = el('li', p.enabled ? null : 'disabled');
    const head = el('div', 'plugin-head');
    head.append(el('strong', null, p.name), enableSwitch(p));
    item.append(head, el('p', null, p.description), el('p', 'muted', p.enabled ? CONTROL_TEXT[p.control] || '' : 'Off: not running in any window.'));
    list.append(item);
  }
  card.append(list);

  const used = group.windows.length
    ? `In use in: ${group.windows.join(', ')}`
    : 'None of your windows is on this site right now.';
  card.append(el('p', `plugin-windows${group.windows.length ? '' : ' muted'}`, used));
  return card;
}

function renderPluginsPage() {
  const heading = el('header', 'plugins-heading');
  heading.append(
    el('h1', null, 'Plugins'),
    el('p', 'muted', 'Plugins add tools for one site. Each one only starts in a window whose page is on its site.'),
  );
  pluginsPage.replaceChildren(heading, ...(current.catalog || []).map(pluginCard));
}

function render() {
  if (!current) return;
  const onPlugins = current.tab === 'plugins';
  for (const tab of tabButtons) tab.classList.toggle('active', tab.dataset.tab === (onPlugins ? 'plugins' : 'windows'));
  pluginsPage.hidden = !onPlugins;
  panels.hidden = onPlugins;
  addButton.hidden = onPlugins;
  if (onPlugins) {
    firstRun.hidden = true;
    renderPluginsPage();
    return;
  }
  const nodes = [];
  for (const panel of current.layout.panels) {
    const account = current.accounts.find((a) => a.id === panel.id);
    if (!account) continue;
    const status = current.status[panel.id];
    nodes.push(panelBar(panel, account, status));
    if (panel.side) nodes.push(sidePanel(panel));
    if (status === 'failed' || status === 'crashed') nodes.push(failureMessage(panel, account));
  }
  for (const rect of current.layout.empty) nodes.push(emptySlot(rect));
  rendering = true;
  try {
    panels.replaceChildren(...nodes);
  } finally {
    rendering = false;
  }
  addButton.disabled = !current.canAdd;
  firstRun.hidden = current.accounts.length > 0;
  renderPlugins();
}

addButton.addEventListener('click', () => window.mosaic.add());
for (const tab of tabButtons) tab.addEventListener('click', () => window.mosaic.setTab(tab.dataset.tab));
document.getElementById('add-first').addEventListener('click', () => window.mosaic.add());
window.mosaic.onPlugins((value) => {
  plugins = value || {};
  renderPlugins();
});
window.mosaic.onState((state) => {
  current = state;
  plugins = state.plugins || {};
  if (editing && !state.accounts.some((a) => a.id === editing.id)) editing = null;
  render();
});
