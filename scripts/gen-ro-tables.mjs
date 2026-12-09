// Regenerates the Ragnarok plugins' tables from the game's public client bundle:
//   src/plugins/ro-common/packet-lengths.json   packet id -> length (-1 = variable)
//   src/plugins/ro-dps/skill-names.json         skill id -> English name
// Run again after a client update if the meter logs "unknown packets":
//   node scripts/gen-ro-tables.mjs
// Ported from ro-classic-idle-helper/tools/gen-tables.mjs (status names dropped: unused here).
import vm from 'node:vm';
import { writeFileSync } from 'node:fs';

const ORIGIN = 'https://play.roclassicidle.com.br';
const COMMON = new URL('../src/plugins/ro-common/', import.meta.url);
const DPS = new URL('../src/plugins/ro-dps/', import.meta.url);
const get = async (path) => (await fetch(`${ORIGIN}/${path}`, { cache: 'no-store' })).text();

const src = await get('Online.js');
const cfg = await get('Config.local.js');
const packetver = Number(/packetver:\s*(\d+)/.exec(cfg)?.[1]);
if (!packetver) throw new Error('packetver not found in Config.local.js');

const year = Math.min(2025, Math.max(2003, Math.floor(packetver / 10000)));
const ID = '[A-Za-z0-9_$]+';
const esc = (s) => s.replace(/\$/g, '\\$');

function extractFunction(text, name) {
  const start = text.indexOf('function ' + name + '(');
  if (start < 0) return null;
  let i = text.indexOf('{', start);
  let depth = 0;
  for (; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) break;
  }
  return text.slice(start, i + 1);
}

function findInit(text, moduleVar) {
  // The bundler may wrap the module: X=e({default:()=>Y}), Y={init:fn}
  const wrapped = new RegExp('[,; ]' + esc(moduleVar) + '=' + ID + '\\(\\{default:\\(\\)=>(' + ID + ')\\}\\)').exec(text);
  if (wrapped) moduleVar = wrapped[1];
  const m = new RegExp('[,; ]' + esc(moduleVar) + '=\\{init:(' + ID + ')\\}').exec(text);
  return m ? { text, initName: m[1] } : null;
}

// ---- packet lengths ----------------------------------------------------------
// The length module is either defined in Online.js or imported from a chunk.
const modVar = new RegExp('packets' + year + '_len_main\\.js":(' + ID + ')').exec(src)?.[1];
if (!modVar) throw new Error('length module not found');

let found = findInit(src, modVar);
if (!found) {
  for (const m of src.matchAll(/import\{([^}]+)\}from"\.\/(pedacos\/[^"]+)"/g)) {
    const pair = m[1].split(',').map((p) => p.split(' as ')).find((p) => (p[1] || p[0]) === modVar);
    if (!pair) continue;
    const chunk = await get(m[2]);
    const exportsBlock = chunk.slice(chunk.lastIndexOf('export{'));
    const local = new RegExp('(' + ID + ') as ' + esc(pair[0]) + '[,}]').exec(exportsBlock)?.[1] || pair[0];
    found = findInit(chunk, local);
    break;
  }
}
const fnSrc = found && extractFunction(found.text, found.initName);
if (!fnSrc) throw new Error('length init function not found');

// The function fills an array declared outside it (e.g. `T=[]`); declare it here.
const outer = new RegExp('[{,; ](' + ID + ')\\[\\d+\\]=').exec(fnSrc)?.[1];
const prelude = outer ? 'var ' + outer + '=[];' : '';
// The function comes from the live site, so it runs in an empty context (no require, process or globals) with a
// time limit, never with Node access. vm is not a hard security boundary; only run this against the real game site.
const table = vm.runInNewContext(
  '(function () {' + prelude + fnSrc + '; return ' + found.initName + '(' + packetver + '); })()',
  Object.create(null),
  { timeout: 2000 },
);
if (!table || typeof table.length !== 'number') throw new Error('length init function returned no table');
table[2431] = table[2431] || -1; // same patches the client applies after init
table[2432] = table[2432] || 7;

const lengths = {};
table.forEach((len, id) => {
  if (len) lengths[id] = len;
});
writeFileSync(new URL('packet-lengths.json', COMMON), JSON.stringify({ packetver, lengths }));
console.log('packetver ' + packetver + ': ' + Object.keys(lengths).length + ' packet lengths written');

// ---- skill names -------------------------------------------------------------
// Ids come from the constant table {NV_BASIC:1,SM_SWORD:2,...} (tabelas-*.js chunk); names
// from the skill info entries {Name:`SM_BASH`,SkillName:`Bash`,...} (conteudo-do-jogo-*.js).
// Falls back to the constant name.
const sources = [src];
for (const m of src.matchAll(/from"\.\/(pedacos\/[^"]+)"/g)) sources.push(await get(m[1]));
const skillIds = {};
const skillNames = {};
for (const text of sources) {
  const block = /\{NV_BASIC:1,SM_SWORD:2,[^}]*\}/.exec(text)?.[0];
  if (block && !Object.keys(skillIds).length) for (const m of block.matchAll(/([A-Za-z0-9_]+):(\d+)/g)) skillIds[m[2]] ??= m[1];
  for (const m of text.matchAll(/\{Name:`([A-Za-z0-9_]+)`,SkillName:`([^`]*)`/g)) skillNames[m[1]] ??= m[2];
}
const skills = {};
for (const [id, key] of Object.entries(skillIds)) skills[id] = skillNames[key] || key;
writeFileSync(new URL('skill-names.json', DPS), JSON.stringify(skills));
console.log(Object.keys(skills).length + ' skill names written (' + Object.keys(skillNames).length + ' with display names)');
