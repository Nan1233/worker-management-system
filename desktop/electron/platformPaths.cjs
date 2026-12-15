const os = require('node:os');
const path = require('node:path');

function getDesktopDataRoot({ platform = process.platform, home = os.homedir() } = {}) {
  const acceptance = require('./task18Acceptance.cjs').getAcceptance();
  if (acceptance) return acceptance.root;
  if (platform === 'win32') {
    const store = require('../package.json').ktcStoreDistribution === true;
    return path.join(home, 'AppData', 'Local', store ? 'KTC-Worker-Management-Store-Test' : 'KTC-Worker-Management');
  }
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'KTC-Worker-Management');
  return path.join(home, '.config', 'KTC-Worker-Management');
}

function getDocumentsRoot({ home = os.homedir() } = {}) {
  const acceptance = require('./task18Acceptance.cjs').getAcceptance();
  if (acceptance) return acceptance.dirs.Documents;
  return path.join(home, 'Documents');
}

module.exports = { getDesktopDataRoot, getDocumentsRoot };
