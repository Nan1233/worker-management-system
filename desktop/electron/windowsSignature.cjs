'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
function readAuthenticode(file) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$s = Get-AuthenticodeSignature -LiteralPath $env:KTC_VERIFY_FILE",
    "[pscustomobject]@{",
    "  status = [string]$s.Status",
    "  message = [string]$s.StatusMessage",
    "  thumbprint = if ($s.SignerCertificate) { [string]$s.SignerCertificate.Thumbprint } else { '' }",
    "  subject = if ($s.SignerCertificate) { [string]$s.SignerCertificate.Subject } else { '' }",
    "  expires = if ($s.SignerCertificate) { $s.SignerCertificate.NotAfter.ToString('o') } else { '' }",
    "} | ConvertTo-Json -Compress"
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const env = { ...process.env, KTC_VERIFY_FILE: file };
  for (const key of ['KTC_TEST_UPDATE_PRIVATE_KEY','KTC_MAIN_UPDATE_PRIVATE_KEY','GH_TOKEN','GITHUB_TOKEN','CSC_LINK','CSC_KEY_PASSWORD']) delete env[key];
  const systemRoot = process.env.SystemRoot;
  if (process.platform !== 'win32' || !systemRoot || !/^[A-Za-z]:\\/.test(systemRoot)) throw new Error('Missing trusted Windows system root');
  const powershell = path.win32.join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const result = spawnSync(powershell, [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded
  ], {
    encoding: 'utf8',
    env,
    windowsHide: true,
    timeout: 30000
  });
  if (result.error || result.status !== 0) {
    throw new Error('Cannot read Authenticode signature: ' + (result.stderr || result.error?.message || 'PowerShell failed'));
  }
  return JSON.parse(result.stdout.replace(/^\uFEFF/, '').trim());
}

function sha256(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buffer = Buffer.alloc(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function assertTrustedSignature(signature, pin, now = Date.now()) {
  if (!/^[a-f0-9]{40}$/i.test(pin || '') || signature.status !== 'Valid'
      || signature.thumbprint?.toUpperCase() !== pin.toUpperCase()
      || !Number.isFinite(Date.parse(signature.expires)) || Date.parse(signature.expires) <= now) {
    throw new Error('Untrusted official release signature');
  }
}
function verifyOfficial(file, pin) {
  if (process.platform !== 'win32') throw new Error('Official signature verification requires Windows');
  assertTrustedSignature(readAuthenticode(file), pin);
  return sha256(file);
}
module.exports = { readAuthenticode, sha256, verifyOfficial, assertTrustedSignature };
