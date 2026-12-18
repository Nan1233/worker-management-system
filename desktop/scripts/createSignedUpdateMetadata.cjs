'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { verifyUpdateMetadata } = require('../electron/updateMetadataTrust.cjs');

function createSignedMetadata({file, pkg, environment, feed, info, env = process.env, now = Date.now()}) {
  if (!['test', 'production'].includes(environment)) throw new Error('Invalid environment');
  const test = environment === 'test';
  const appId = test ? 'vn.ktc.productioncontrol.test' : 'vn.ktc.productioncontrol';
  if (pkg.ktcOfficialAppId !== appId || pkg.ktcDeploymentEnvironment !== environment || pkg.ktcUpdateChannel !== feed.channel ||
      pkg.ktcStoreDistribution || pkg.ktcAcceptanceProfile !== undefined || pkg.ktcTask18Package !== undefined ||
      pkg.ktcTask18Acceptance !== undefined || pkg.ktcDistributionFeeds?.[environment] !== feed.owner + '/' + feed.repo) {
    throw new Error('Invalid official package identity');
  }
  const keys = pkg.ktcUpdateTrustKeys;
  let key;
  try {
    key = crypto.createPrivateKey(env[test ? 'KTC_TEST_UPDATE_PRIVATE_KEY' : 'KTC_MAIN_UPDATE_PRIVATE_KEY']);
    if (key.asymmetricKeyType !== 'ed25519' || !crypto.createPublicKey(key).equals(crypto.createPublicKey(keys[environment]))) throw new Error();
  } catch {
    throw new Error('Missing or incorrect publisher signing key');
  }
  const fd = fs.openSync(file, 'r');
  let size, sha512;
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile()) throw new Error('Invalid installer');
    const hash = crypto.createHash('sha512');
    const buffer = Buffer.alloc(1024 * 1024);
    size = 0;
    let n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, n));
      size += n;
    }
    const after = fs.fstatSync(fd);
    if (size !== before.size || size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('Installer changed');
    sha512 = hash.digest('base64');
  } finally { fs.closeSync(fd); }
  const metadata = {schema:1, environment, repository:feed.owner+'/'+feed.repo,
    channel:feed.channel, version:pkg.version, artifact:path.basename(file),
    appId, acceptance:false, sha512, size, expiresAt:now+7*86400000};
  const bytes = Buffer.from(JSON.stringify(metadata), 'utf8');
  const envelope = {payload:bytes.toString('base64'), signature:crypto.sign(null,bytes,key).toString('base64')};
  verifyUpdateMetadata({envelope, info, settings:feed, environment, currentVersion:'0.0.0',
    keys, feeds:pkg.ktcDistributionFeeds, now});
  return envelope;
}
module.exports = { createSignedMetadata };
