// Draws the top bar, each panel's bar, failure messages and empty slots. Labels always go through textContent.
const panels = document.getElementById('panels');
const addButton = document.getElementById('add');
const firstRun = document.getElementById('first-run');
const FAILED_TEXT = "Couldn't load the game. Check your internet and press Reload.";

let current = null;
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

  const enlarged = current.enlargedId === account.id;
  bar.append(
    button(enlarged ? 'Restore' : 'Enlarge', () => window.roMulti.toggleEnlarge(account.id)),
    button('Reload', () => window.roMulti.reload(account.id)),
    button('Remove', () => window.roMulti.remove(account.id)),
  );
  return bar;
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
}

addButton.addEventListener('click', () => window.roMulti.add());
document.getElementById('add-first').addEventListener('click', () => window.roMulti.add());
window.roMulti.onState((state) => {
  current = state;
  if (editing && !state.accounts.some((a) => a.id === editing.id)) editing = null;
  render();
});
