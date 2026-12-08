'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const INSTALLER = 'KTC-Production-Control-Setup.exe';
const BLOCKMAP = INSTALLER + '.blockmap';
const MANIFEST = 'latest.yml';

function sha512(file) {
  return crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');
}

function requireFile(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size <= 0) throw new Error('Missing or empty production update asset: ' + file);
  return stat.size;
}

function verifyStableUpdateManifest({ directory, version }) {
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) throw new Error('Invalid stable Desktop version.');
  const installerPath = path.join(directory, INSTALLER);
  const blockmapPath = path.join(directory, BLOCKMAP);
  const manifestPath = path.join(directory, MANIFEST);
  const size = requireFile(installerPath);
  requireFile(blockmapPath);
  requireFile(manifestPath);
  const hash = sha512(installerPath);
  const manifest = fs.readFileSync(manifestPath, 'utf8');
  const versionMatch = /^version:\s*['"]?([^\s'"]+)/m.exec(manifest);
  const urlMatch = /^\s*-\s*url:\s*['"]?([^\s'"]+)/m.exec(manifest);
  const pathMatch = /^path:\s*['"]?([^\s'"]+)/m.exec(manifest);
  const sizeMatch = /^\s+size:\s*(\d+)\s*$/m.exec(manifest);
  const hashes = [...manifest.matchAll(/^\s*sha512:\s*(\S+)\s*$/gm)].map(match => match[1]);
  if (versionMatch?.[1] !== version
    || urlMatch?.[1] !== INSTALLER
    || pathMatch?.[1] !== INSTALLER
    || sizeMatch?.[1] !== String(size)
    || hashes.length < 1
    || hashes.some(value => value !== hash)) {
    throw new Error('latest.yml does not match the production Setup bytes/version; refusing to publish.');
  }
  console.log('[KTC] Stable update manifest verified:', { version, installer: INSTALLER, size, sha512Prefix: hash.slice(0, 12) });
  return { version, installer: INSTALLER, size, sha512: hash };
}

if (require.main === module) {
  const pkg = require('../package.json');
  const directory = path.resolve(process.argv[2] || path.join(__dirname, '..', 'release'));
  try { verifyStableUpdateManifest({ directory, version: pkg.version }); }
  catch (error) { console.error('[KTC] Stable manifest verification failed:', error.message); process.exitCode = 1; }
}

module.exports = { verifyStableUpdateManifest, sha512 };
