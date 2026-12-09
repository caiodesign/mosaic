// How plugins are shown on the Plugins tab: grouped by the site they belong to. Every plugin in ./index.js must be in
// exactly one group (a test checks this). `matches` is the same check the plugins use, so the tab can never claim a
// site the plugins do not actually run on.
const { ORIGIN, matchesGame } = require('./ro-common/game');

const GROUPS = [
  {
    id: 'ro-classic-idle',
    name: 'RO Classic Idle',
    description: 'Tools for Ragnarok Classic Idle. They read the game and use its own buttons; they never play for you.',
    site: ORIGIN + '/',
    siteNote: 'and every page on that site',
    matches: matchesGame,
    plugins: ['ro-dps', 'ro-anti-idle'],
  },
];

// Plain data for the UI: each group with its plugins (and whether each is switched on, from `isOn`) and the windows
// whose saved address is on its site.
function describeCatalog(plugins, accounts, isOn = (p) => p.enabledByDefault !== false) {
  return GROUPS.map((group) => ({
    id: group.id,
    name: group.name,
    description: group.description,
    site: group.site,
    siteNote: group.siteNote,
    plugins: group.plugins
      .map((id) => plugins.find((p) => p.id === id))
      .filter(Boolean)
      .map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description || '',
        control: p.ui && p.ui.toggle ? 'switch' : p.ui && p.ui.panel ? 'panel' : 'none',
        enabled: Boolean(isOn(p)),
      })),
    windows: accounts.filter((a) => group.matches(a.url)).map((a) => a.label),
  }));
}

module.exports = { GROUPS, describeCatalog };
