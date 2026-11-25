// Draws the top bar, each panel's bar, failure messages and empty slots. Labels always go through textContent.
const panels = document.getElementById('panels');
const addButton = document.getElementById('add');
const firstRun = document.getElementById('first-run');
const FAILED_TEXT = "Couldn't load the game. Check your internet and press Reload.";

let current = null;
let plugins = {}; // account id -> plugins for its current page, refreshed about once a second
let editing = null; // { id, value } while a label is being renamed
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

function labelEditor(account) {
  const input = el('input', 'label-input');
  input.maxLength = 30;
  input.value = editing.value;
  input.addEventListener('input', () => {
    editing.value = input.value;
  });
  input.addEventListener('keydown', async (event) => {
    if (event.key === 'Escape') {
      editing = null;
      render();
    } else if (event.key === 'Enter') {
      const value = input.value;
      editing = null;
      await window.roMulti.rename(account.id, value);
      render();
    }
  });
  input.addEventListener('blur', () => {
    if (rendering) return; // the input was only replaced by a redraw
    if (editing && editing.id === account.id) {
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

  if (editing && editing.id === account.id) {
    bar.append(labelEditor(account));
  } else {
    const label = el('span', 'label', account.label);
    label.title = 'Click to rename';
    label.addEventListener('click', () => {
      editing = { id: account.id, value: account.label };
      render();
    });
    bar.append(label);
  }

  const slot = el('span', 'plugin-slot');
  slot.dataset.account = account.id;
  bar.append(slot);

  const enlarged = current.enlargedId === account.id;
  bar.append(
    button(enlarged ? 'Restore' : 'Enlarge', () => window.roMulti.toggleEnlarge(account.id)),
    button('Reload', () => window.roMulti.reload(account.id)),
    button('Remove', () => window.roMulti.remove(account.id)),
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
        run: () => window.roMulti.setPluginActive(account.id, p.id, !p.active),
      });
    }
    if (p.ui.panel && p.running) {
      const view = window.pluginViews && window.pluginViews[p.id];
      const text = view && view.summary ? view.summary(p.status) : p.name;
      const open = pluginOpen(account, p.id);
      items.push({ key: `${p.id}:panel`, text, on: open, title: open ? `Hide the ${p.name}` : `Show the ${p.name}`, run: () => window.roMulti.setPluginOpen(account.id, p.id, !open) });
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
  view.render(p.status, box, (name) => window.roMulti.pluginAction(account.id, p.id, name), account.id);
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
  box.append(el('div', null, FAILED_TEXT), button('Reload', () => window.roMulti.reload(account.id)));
  return box;
}

function emptySlot(rect) {
  const box = el('div', 'slot');
  place(box, rect);
  box.append(el('div', null, 'Empty slot'));
  const add = button('+ Add account', () => window.roMulti.add());
  add.disabled = !current.canAdd;
  box.append(add);
  return box;
}

function render() {
  if (!current) return;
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

addButton.addEventListener('click', () => window.roMulti.add());
document.getElementById('add-first').addEventListener('click', () => window.roMulti.add());
window.roMulti.onPlugins((value) => {
  plugins = value || {};
  renderPlugins();
});
window.roMulti.onState((state) => {
  current = state;
  plugins = state.plugins || {};
  if (editing && !state.accounts.some((a) => a.id === editing.id)) editing = null;
  render();
});
