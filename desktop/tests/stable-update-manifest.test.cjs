'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { verifyStableUpdateManifest } = require('../scripts/verifyStableUpdateManifest.cjs');

test('stable update manifest must match the exact signed Setup bytes and package version', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc-stable-manifest-'));
  try {
    const setup = path.join(dir, 'KTC-Production-Control-Setup.exe');
    fs.writeFileSync(setup, Buffer.from('signed setup fixture'));
    fs.writeFileSync(setup + '.blockmap', 'blockmap');
    const stat = fs.statSync(setup);
    const hash = createHash('sha512').update(fs.readFileSync(setup)).digest('base64');
    fs.writeFileSync(path.join(dir, 'latest.yml'), [
      'version: 1.9.27',
      'files:',
      '  - url: KTC-Production-Control-Setup.exe',
      '    sha512: ' + hash,
      '    size: ' + stat.size,
      'path: KTC-Production-Control-Setup.exe',
      'sha512: ' + hash,
      "releaseDate: '2026-12-07T00:00:00.000Z'",
      ''
    ].join('\n'));
    assert.equal(verifyStableUpdateManifest({ directory: dir, version: '1.9.27' }).size, stat.size);
    fs.writeFileSync(path.join(dir, 'latest.yml'), 'version: 1.9.27\npath: KTC-Production-Control-Setup.exe\nsha512: invalid\n');
    assert.throws(() => verifyStableUpdateManifest({ directory: dir, version: '1.9.27' }), /does not match/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
