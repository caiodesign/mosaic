const test = require('node:test');
const assert = require('node:assert/strict');
const PLUGINS = require('../src/plugins');
const { GROUPS, describeCatalog } = require('../src/plugins/catalog');

test('every plugin is in exactly one group and has a description', () => {
  const listed = GROUPS.flatMap((g) => g.plugins);
  assert.deepEqual([...listed].sort(), PLUGINS.map((p) => p.id).sort());
  assert.equal(new Set(listed).size, listed.length);
  for (const p of PLUGINS) assert.ok(p.description, p.id);
});

test('a group claims only the site its plugins really run on', () => {
  for (const group of GROUPS) {
    for (const id of group.plugins) {
      const plugin = PLUGINS.find((p) => p.id === id);
      assert.equal(plugin.matches(group.site), true, `${id} runs on ${group.site}`);
      assert.equal(plugin.matches('https://example.com/'), false, `${id} stays off elsewhere`);
    }
  }
});

test('the RO Classic Idle group shows its site and the windows on it', () => {
  const accounts = [
    { label: 'Main', url: 'https://play.roclassicidle.com.br/' },
    { label: 'Docs', url: 'https://example.com/' },
    { label: 'Alt', url: 'https://play.roclassicidle.com.br/jogo' },
  ];
  const [ro] = describeCatalog(PLUGINS, accounts);
  assert.equal(ro.name, 'RO Classic Idle');
  assert.equal(ro.site, 'https://play.roclassicidle.com.br/');
  assert.deepEqual(ro.windows, ['Main', 'Alt']);
  assert.deepEqual(ro.plugins.map((p) => [p.id, p.control, p.enabled]), [['ro-dps', 'panel', true], ['ro-anti-idle', 'switch', true]]);
});

test('the catalog shows each plugin as on or off from the given choice', () => {
  const [ro] = describeCatalog(PLUGINS, [], (p) => p.id !== 'ro-dps');
  assert.deepEqual(ro.plugins.map((p) => [p.id, p.enabled]), [['ro-dps', false], ['ro-anti-idle', true]]);
});
