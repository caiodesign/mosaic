// One-time import: turns saved login sessions from another Electron data folder into RO Multi accounts.
const fs = require('node:fs');
const path = require('node:path');
const S = require('./state');

function importLogins({ sourceUserData, targetUserData, sources }) {
  const stateFile = path.join(targetUserData, 'state.json');
  let state = S.loadState(stateFile);
  if (state.accounts.length) throw new Error('RO Multi already has accounts; import skipped so nothing is overwritten');

  const imported = [];
  for (const { partitionDir, label } of sources) {
    const from = path.join(sourceUserData, 'Partitions', partitionDir);
    if (!fs.existsSync(from)) continue;
    const added = S.addAccount(state);
    if (!added.account) break;
    state = S.renameAccount(added.state, added.account.id, label).state;
    fs.cpSync(from, path.join(targetUserData, 'Partitions', added.account.id), { recursive: true });
    imported.push(label);
  }

  fs.mkdirSync(targetUserData, { recursive: true });
  S.saveState(stateFile, state);
  return { imported };
}

module.exports = { importLogins };
