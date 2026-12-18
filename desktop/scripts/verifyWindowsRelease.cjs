'use strict';

// Windows-only post-build verification; never imports private signing keys.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { readAuthenticode, sha256, verifyOfficial, assertTrustedSignature } = require('../electron/windowsSignature.cjs');

function verify(file) {
  if (!fs.existsSync(file)) throw new Error('Missing build artifact: ' + file);
  const signature = readAuthenticode(file);
  if (!signature.thumbprint || !['Valid', 'UntrustedRoot', 'NotTrusted'].includes(signature.status)) {
    throw new Error('Signature verification failed for ' + path.basename(file) + ': ' + signature.status + ' ' + signature.message);
  }
  if (signature.expires && Date.parse(signature.expires) < Date.now()) {
    throw new Error('Signing certificate expired: ' + path.basename(file));
  }
  if (signature.status !== 'Valid') {
    console.warn('[WARN] ' + path.basename(file) + ': signature is present but Windows does not trust the certificate (' + signature.status + ').');
  }
  return {
    file: path.basename(file),
    sha256: sha256(file),
    signatureStatus: signature.status,
    signerSubject: signature.subject,
    signerThumbprint: signature.thumbprint,
    signerExpires: signature.expires
  };
}

function main() {
  if (process.platform !== 'win32') throw new Error('Release verification must run on Windows.');
  const root = path.resolve(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const release = path.resolve(root, pkg.build.directories.output);
  const setup = path.join(release, pkg.build.nsis.artifactName);
  const appExe = path.join(release, 'win-unpacked', pkg.build.productName + '.exe');

  const artifacts = [verify(setup), verify(appExe)];
  const manifest = {
    packageVersion: pkg.version,
    verifiedAt: new Date().toISOString(),
    platform: os.platform(),
    artifacts,
    note: 'Self-signed certificates do not establish SmartScreen reputation or bypass Smart App Control.'
  };
  fs.writeFileSync(path.join(release, 'KTC-release-verification.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(release, 'SHA256SUMS.txt'), artifacts.map(a => a.sha256 + '  ' + a.file).join('\n') + '\n');
  console.log('[PASS] Setup and app EXE carry Authenticode signatures. SHA-256 manifest generated.');
  if (artifacts.some(a => a.signatureStatus !== 'Valid')) {
    console.warn('[WARN] At least one signature is not trusted by this Windows installation; SmartScreen may still block Setup.');
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('[FAIL] Windows release verification:', error.message);
    process.exitCode = 1;
  }
}

module.exports = { sha256, verify, verifyOfficial, assertTrustedSignature };
