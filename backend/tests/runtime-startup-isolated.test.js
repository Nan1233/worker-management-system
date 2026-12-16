'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const backendDir = path.resolve(__dirname, '..');
const DATABASE_ENV_KEYS = [
  'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_SSL',
  'DB_SSL_CA', 'TIDB_DATABASE_URL', 'DATABASE_URL', 'MYSQL_HOST',
  'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_DATABASE', 'JWT_SECRET'
];

function isolatedEnvironment(overrides = {}) {
  const env = { ...process.env };
  for (const key of DATABASE_ENV_KEYS) delete env[key];
  delete env.KTC_CLOUDFLARE_WORKER;
  delete env.KTC_ENVIRONMENT;
  return { ...env, ...overrides };
}

function collectProcess(env, timeoutMs = 12000, stopOnMarker = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: backendDir,
      env: isolatedEnvironment(env),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    let settled = false;
    const append = (chunk) => { output += chunk.toString(); if (stopOnMarker && output.includes(stopOnMarker)) child.kill('SIGKILL'); };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      if (!settled) {
        settled = true;
        reject(new Error('isolated backend did not terminate in time; output: ' + output));
      }
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timeout);
      if (!settled) { settled = true; reject(error); }
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      if (!settled) {
        settled = true;
        resolve({ code, signal, output });
      }
    });
  });
}

test('production startup rejects missing required configuration before opening an HTTP listener', async () => {
  const result = await collectProcess({ NODE_ENV: 'production', PORT: '0' }, 12000, 'startup_environment_invalid');
  assert.equal(result.signal, 'SIGKILL', 'harness stops process after verifying fail-fast configuration rejection');
  assert.match(result.output, /startup_environment_invalid/);
  assert.match(result.output, /ENVIRONMENT_VALIDATION_FAILED/);
  assert.doesNotMatch(result.output, /Server running; port=/);
  assert.doesNotMatch(result.output, /Database connected/);
});

test('development startup serves liveness but remains not-ready and exits when database configuration is absent', async () => {
  const port = 43000 + (process.pid % 15000);
  const resultPromise = collectProcess({
    NODE_ENV: 'development',
    PORT: String(port),
    STARTUP_FAILURE_EXIT_MS: '5000'
  });
  let liveResponse = null;
  let readyResponse = null;
  let readyPayload = null;
  const deadline = Date.now() + 3500;
  while (Date.now() < deadline && (!liveResponse || !readyResponse)) {
    try {
      liveResponse = await fetch('http://127.0.0.1:' + port + '/api/health/live');
      readyResponse = await fetch('http://127.0.0.1:' + port + '/api/health/ready');
      readyPayload = await readyResponse.json();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  assert.ok(liveResponse, 'isolated HTTP listener must start');
  assert.equal(liveResponse.status, 200);
  const livePayload = await liveResponse.json();
  assert.equal(livePayload.status, 'live');
  assert.ok(readyResponse, 'readiness endpoint must respond');
  assert.equal(readyResponse.status, 503);
  assert.equal(readyPayload.status, 'not_ready');
  assert.equal(readyPayload.schemaReady, false);
  assert.equal(readyPayload.schemaContractVersion, 28);
  const result = await resultPromise;
  assert.equal(result.code, 1);
  assert.match(result.output, /startup_not_ready/);
  assert.match(result.output, /DATABASE_STARTUP_FAILED/);
  assert.match(result.output, /Thiếu biến môi trường database/);
  assert.match(result.output, /runtime still not ready after startup failure/);
  assert.doesNotMatch(result.output, /Database connected/);
});
