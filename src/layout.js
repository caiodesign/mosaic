// Pure layout math: where each account's bar and game view go inside the window.
const TOP_BAR_HEIGHT = 36;
const PANEL_BAR_HEIGHT = 26;
const GAP = 2;
const SIDE_WIDTH = 260; // a plugin's side panel, at most half the panel

const nonNegative = (n) => Math.max(0, n);

function rect(x, y, width, height) {
  return { x, y, width: nonNegative(width), height: nonNegative(height) };
}

// Splits a length into two parts separated by GAP: [firstStart, firstSize, secondStart, secondSize].
function split(start, length) {
  const first = Math.floor((length - GAP) / 2);
  return [start, first, start + first + GAP, length - first - GAP];
}

// With a side panel open, the game gives up a strip on the right of its own cell, never another account's space.
function panel(id, cell, withSide) {
  const bar = rect(cell.x, cell.y, cell.width, Math.min(PANEL_BAR_HEIGHT, cell.height));
  const top = cell.y + PANEL_BAR_HEIGHT;
  const height = cell.height - PANEL_BAR_HEIGHT;
  if (!withSide) return { id, bar, game: rect(cell.x, top, cell.width, height) };
  const side = Math.min(SIDE_WIDTH, Math.floor(cell.width / 2));
  const gameWidth = cell.width - side - GAP;
  return { id, bar, game: rect(cell.x, top, gameWidth, height), side: rect(cell.x + nonNegative(gameWidth) + GAP, top, side, height) };
}

function computeLayout({ width, height, ids, enlargedId, sideIds = [] }) {
  const sideOpen = new Set(sideIds);
  const panelFor = (id, cell) => panel(id, cell, sideOpen.has(id));
  const area = rect(0, TOP_BAR_HEIGHT, width, height - TOP_BAR_HEIGHT);
  if (!ids.length) return { panels: [], hidden: [], empty: [] };

  if (enlargedId && ids.includes(enlargedId)) {
    return { panels: [panelFor(enlargedId, area)], hidden: ids.filter((id) => id !== enlargedId), empty: [] };
  }

  if (ids.length === 1) return { panels: [panelFor(ids[0], area)], hidden: [], empty: [] };

  const [x1, w1, x2, w2] = split(area.x, area.width);
  if (ids.length === 2) {
    return {
      panels: [panelFor(ids[0], rect(x1, area.y, w1, area.height)), panelFor(ids[1], rect(x2, area.y, w2, area.height))],
      hidden: [],
      empty: [],
    };
  }

  const [y1, h1, y2, h2] = split(area.y, area.height);
  const cells = [rect(x1, y1, w1, h1), rect(x2, y1, w2, h1), rect(x1, y2, w1, h2), rect(x2, y2, w2, h2)];
  const shown = ids.slice(0, 4);
  return {
    panels: shown.map((id, i) => panelFor(id, cells[i])),
    hidden: [],
    empty: cells.slice(shown.length),
  };
}

module.exports = { computeLayout, TOP_BAR_HEIGHT, PANEL_BAR_HEIGHT, GAP, SIDE_WIDTH };
