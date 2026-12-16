// Compatibility entry point: validate the build directory without rewriting assets.
const fs = require('node:fs');
const path = require('node:path');
function verifyBuild(dist = path.resolve(__dirname, '../dist')) {
  if (!fs.statSync(dist).isDirectory()) throw new Error('Expected build directory');
  if (!fs.statSync(path.join(dist, 'index.html')).isFile()) throw new Error('Expected index.html');
}
if (require.main === module) verifyBuild();
module.exports = { verifyBuild };
