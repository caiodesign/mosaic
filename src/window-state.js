// Restores the saved window rectangle only if a usable part of it is still on a connected screen.
const MIN_VISIBLE = 100;

function overlap(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { width, height };
}

function restoreBounds(saved, displays, defaults) {
  if (!saved) return defaults;
  const visible = displays.some(({ workArea }) => {
    const o = overlap(saved, workArea);
    return o.width >= MIN_VISIBLE && o.height >= MIN_VISIBLE;
  });
  return visible ? saved : defaults;
}

module.exports = { restoreBounds };
