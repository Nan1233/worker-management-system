const os = require('node:os');
const path = require('node:path');

function getDesktopDataRoot({ platform = process.platform, home = os.homedir() } = {}) {
  const acceptance = require('./task18Acceptance.cjs').getAcceptance();
  if (acceptance) return acceptance.root;
  const pkg = require('../package.json');
  const environment = pkg.ktcDeploymentEnvironment;
  if (!['test', 'production'].includes(environment)) {
    throw new Error('Invalid desktop data environment');
  }
  const store = pkg.ktcStoreDistribution === true;
  if (store && (environment !== 'test' || platform !== 'win32')) {
    throw new Error('Invalid Store desktop data environment');
  }
  const directory = store ? 'KTC-Worker-Management-Store-Test'
    : environment === 'test' ? 'KTC-Worker-Management-Test'
      : 'KTC-Worker-Management';
  if (platform === 'win32') return path.join(home, 'AppData', 'Local', directory);
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', directory);
  return path.join(home, '.config', directory);
}

function getDocumentsRoot({ home = os.homedir() } = {}) {
  const acceptance = require('./task18Acceptance.cjs').getAcceptance();
  if (acceptance) return acceptance.dirs.Documents;
  return path.join(home, 'Documents');
}

module.exports = { getDesktopDataRoot, getDocumentsRoot };
