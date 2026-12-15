'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  TEST_FRONTEND_ORIGIN,
  PRODUCTION_FRONTEND_ORIGIN,
  resolveCloudflareDeploymentProfile,
  validateCloudflareRuntimeSecrets,
} = require('../config/cloudflareDeploymentProfile.cjs');

const backendRoot = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(backendRoot, file), 'utf8');
const { parseJsonc: parseJsoncText } = require('../../scripts/lib/jsonc.cjs');
const parseJsonc = (file) => parseJsoncText(read(file));

test('Cloudflare TEST profile is explicitly isolated to TEST frontend origin', () => {
  const config = parseJsonc('wrangler.jsonc');
  assert.equal(config.name, 'ktc-be-test');
  assert.equal(config.vars.KTC_ENVIRONMENT, 'test');
  assert.equal(config.vars.NODE_ENV, 'test');
  assert.equal(config.vars.DB_NAME, 'worker_management_test');
  assert.deepEqual(config.secrets.required, ['JWT_SECRET', 'GOOGLE_SERVICE_ACCOUNT']);
  assert.equal(config.vars.DB_SSL_CA, undefined, 'Cloudflare Worker uses TiDB TLS verification and does not consume the Node-only CA variable');
  assert.equal(config.vars.KTC_FRONTEND_ORIGIN, TEST_FRONTEND_ORIGIN);
  const profile = resolveCloudflareDeploymentProfile(config.vars);
  assert.equal(profile.environment, 'test');
  assert.deepEqual(profile.allowedOrigins, [TEST_FRONTEND_ORIGIN]);
  assert.equal(profile.masterDataBootstrapEnabled, false);
});

test('Cloudflare production profile is explicit and does not contain secrets', () => {
  const config = parseJsonc('wrangler.production.jsonc');
  assert.equal(config.name, 'ktc-backend');
  assert.equal(config.vars.KTC_ENVIRONMENT, 'production');
  assert.equal(config.vars.NODE_ENV, 'production');
  assert.deepEqual(config.secrets.required, ['JWT_SECRET', 'DB_PASSWORD', 'TIDB_DATABASE_URL']);
  assert.equal(config.vars.KTC_FRONTEND_ORIGIN, PRODUCTION_FRONTEND_ORIGIN);
  assert.equal(config.vars.KTC_RUN_MASTER_DATA_BOOTSTRAP, 'false');
  assert.equal(Object.keys(config.vars).some((key) => /password|secret|database_url|tidb_url/i.test(key)), false);
  const profile = resolveCloudflareDeploymentProfile(config.vars);
  assert.equal(profile.environment, 'production');
  assert.deepEqual(profile.allowedOrigins, [PRODUCTION_FRONTEND_ORIGIN]);
  assert.equal(profile.masterDataBootstrapEnabled, false);
});

test('Cloudflare profile rejects missing environment and cross-environment origins', () => {
  assert.throws(
    () => resolveCloudflareDeploymentProfile({ KTC_FRONTEND_ORIGIN: TEST_FRONTEND_ORIGIN }),
    { code: 'CLOUDFLARE_PROFILE_INVALID' }
  );
  assert.throws(
    () => resolveCloudflareDeploymentProfile({
      KTC_ENVIRONMENT: 'production',
      KTC_FRONTEND_ORIGIN: PRODUCTION_FRONTEND_ORIGIN,
      CORS_ORIGINS: TEST_FRONTEND_ORIGIN,
    }),
    { code: 'CLOUDFLARE_PROFILE_CROSS_ENV_ORIGIN' }
  );
  assert.throws(
    () => resolveCloudflareDeploymentProfile({
      KTC_ENVIRONMENT: 'test',
      KTC_FRONTEND_ORIGIN: PRODUCTION_FRONTEND_ORIGIN,
    }),
    { code: 'CLOUDFLARE_PROFILE_ORIGIN_MISMATCH' }
  );
});

test('Cloudflare production fails closed when NODE_ENV is missing or still test', () => {
  for (const nodeEnv of [undefined, '', 'test', 'development']) {
    assert.throws(
      () => resolveCloudflareDeploymentProfile({
        KTC_ENVIRONMENT: 'production',
        KTC_FRONTEND_ORIGIN: PRODUCTION_FRONTEND_ORIGIN,
        NODE_ENV: nodeEnv,
      }),
      { code: 'CLOUDFLARE_NODE_ENV_MISMATCH' }
    );
  }
  assert.equal(resolveCloudflareDeploymentProfile({
    KTC_ENVIRONMENT: 'production',
    KTC_FRONTEND_ORIGIN: PRODUCTION_FRONTEND_ORIGIN,
    NODE_ENV: 'production',
  }).environment, 'production');
  assert.throws(
    () => resolveCloudflareDeploymentProfile({
      KTC_ENVIRONMENT: 'test',
      KTC_FRONTEND_ORIGIN: TEST_FRONTEND_ORIGIN,
      NODE_ENV: 'production',
    }),
    { code: 'CLOUDFLARE_NODE_ENV_MISMATCH' }
  );
});

test('Cloudflare production rejects account-side master-data bootstrap drift', () => {
  assert.throws(
    () => resolveCloudflareDeploymentProfile({
      KTC_ENVIRONMENT: 'production',
      KTC_FRONTEND_ORIGIN: PRODUCTION_FRONTEND_ORIGIN,
      NODE_ENV: 'production',
      KTC_RUN_MASTER_DATA_BOOTSTRAP: 'true',
    }),
    { code: 'CLOUDFLARE_PRODUCTION_BOOTSTRAP_FORBIDDEN' }
  );
  const profile = resolveCloudflareDeploymentProfile({
    KTC_ENVIRONMENT: 'production',
    KTC_FRONTEND_ORIGIN: PRODUCTION_FRONTEND_ORIGIN,
    NODE_ENV: 'production',
    KTC_RUN_MASTER_DATA_BOOTSTRAP: 'false',
  });
  assert.equal(profile.masterDataBootstrapEnabled, false);
});

test('Cloudflare Worker uses profile-driven CORS and has no request-triggered master-data seed path', () => {
  const worker = read('cloudflare-worker.js');
  assert.match(worker, /resolveCloudflareDeploymentProfile/);
  assert.doesNotMatch(worker, /const cloudflareFrontendOrigin\s*=|const cloudflareTestFrontendOrigin\s*=/);
  assert.match(worker, /resolveCloudflareDeploymentProfile/);
  assert.doesNotMatch(worker, /ensureCloudflareSeeded|ensureGcDefectMasterData|ensureGcLong2801Lt/);
  assert.doesNotMatch(worker, /masterDataCache\.clear/);
});

test('Cloudflare TEST rejects MAIN database names and mismatched TiDB URL paths', () => {
  const base = {
    KTC_ENVIRONMENT: 'test',
    DB_NAME: 'worker_management_test',
    TIDB_DATABASE_URL: 'mysql://user:password@tidb.example:4000/worker_management_test',
    JWT_SECRET: 'x'.repeat(40),
  };
  assert.deepEqual(validateCloudflareRuntimeSecrets(base), { valid: true });
  assert.throws(() => validateCloudflareRuntimeSecrets({
    ...base,
    DB_NAME: 'worker_management',
  }), { code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING' });
  assert.throws(() => validateCloudflareRuntimeSecrets({
    ...base,
    TIDB_DATABASE_URL: 'mysql://user:password@tidb.example:4000/worker_management',
  }), { code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING' });
});

test('Cloudflare runtime rejects malformed URL credentials and URL/split-binding drift', () => {
  const base = {
    KTC_ENVIRONMENT: 'test',
    DB_NAME: 'worker_management_test',
    DB_USER: 'worker',
    DB_PASSWORD: 'p@ss%word',
    TIDB_DATABASE_URL: 'mysql://worker:p%40ss%25word@tidb.example:4000/worker_management_test',
    JWT_SECRET: 'x'.repeat(40),
  };
  assert.deepEqual(validateCloudflareRuntimeSecrets(base), { valid: true });
  assert.throws(() => validateCloudflareRuntimeSecrets({
    ...base,
    TIDB_DATABASE_URL: 'mysql://worker:p%word@tidb.example:4000/worker_management_test',
  }), { code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING' });
  assert.throws(() => validateCloudflareRuntimeSecrets({
    ...base,
    TIDB_DATABASE_URL: 'mysql://other:p%40ss%25word@tidb.example:4000/worker_management_test',
  }), { code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING' });
  assert.throws(() => validateCloudflareRuntimeSecrets({
    ...base,
    TIDB_DATABASE_URL: 'mysql://worker:other@tidb.example:4000/worker_management_test',
  }), { code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING' });
});

test('Cloudflare runtime requires TiDB connection material and a strong JWT secret', () => {
  assert.throws(() => validateCloudflareRuntimeSecrets({}), {
    code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING',
  });
  assert.throws(() => validateCloudflareRuntimeSecrets({
    TIDB_DATABASE_URL: 'not-a-url',
    JWT_SECRET: 'x'.repeat(40),
  }), { code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING' });
  assert.throws(() => validateCloudflareRuntimeSecrets({
    TIDB_DATABASE_URL: 'https://tidb.example/ktc',
    JWT_SECRET: 'x'.repeat(40),
  }), { code: 'CLOUDFLARE_RUNTIME_SECRET_MISSING' });
  assert.deepEqual(validateCloudflareRuntimeSecrets({
    TIDB_DATABASE_URL: 'mysql://user:password@tidb.example:4000/ktc',
    JWT_SECRET: 'x'.repeat(40),
  }), { valid: true });
});

test('Cloudflare Worker CORS does not include the opposite environment or legacy Render frontend by default', () => {
  const worker = read('cloudflare-worker.js');
  const server = read('server.js');
  assert.equal(worker.includes('worker-management-system-3-dzox.onrender.com'), false);
  assert.doesNotMatch(worker, /cloudflareTestFrontendOrigin|cloudflareFrontendOrigin/);
  assert.equal(server.includes('worker-management-system-3-dzox.onrender.com'), false);
  assert.match(server, /const defaults = isProduction/);
});

test('production database identity is checked symmetrically for URL and split credentials',()=>{
 const base={KTC_ENVIRONMENT:'production',JWT_SECRET:'x'.repeat(40)};
 const url='mysql://synthetic:synthetic-password@tidb.example:4000/';
 assert.deepEqual(validateCloudflareRuntimeSecrets({...base,TIDB_DATABASE_URL:url+'worker_management'}),{valid:true});
 assert.deepEqual(validateCloudflareRuntimeSecrets({...base,DB_HOST:'tidb.example',DB_USER:'synthetic',DB_PASSWORD:'synthetic-password',DB_NAME:'worker_management'}),{valid:true});
 for(const override of [
  {TIDB_DATABASE_URL:url+'worker_management_test'},
  {TIDB_DATABASE_URL:url+'other'},
  {TIDB_DATABASE_URL:url},
  {TIDB_DATABASE_URL:url+'worker_management',TIDB_DATABASE:'worker_management_test'},
  {DB_HOST:'tidb.example',DB_USER:'synthetic',DB_PASSWORD:'synthetic-password',DB_NAME:'worker_management_test'},
  {TIDB_DATABASE_URL:url+'worker_management%20'}
 ]){
  assert.throws(()=>validateCloudflareRuntimeSecrets({...base,...override}),error=>{
   assert.equal(error.code,'CLOUDFLARE_RUNTIME_SECRET_MISSING');
   assert.doesNotMatch(error.message,/synthetic-password|mysql:\/\/synthetic|tidb\.example/);
   return true;
  });
 }
});
test('explicit invalid environment cannot bypass identity checks; local profiles retain existing generic credential validation',()=>{
 const base={JWT_SECRET:'x'.repeat(40),TIDB_DATABASE_URL:'mysql://synthetic:synthetic-password@localhost:4000/local_fixture'};
 for(const environment of ['development','local','']) assert.deepEqual(validateCloudflareRuntimeSecrets({...base,KTC_ENVIRONMENT:environment}),{valid:true});
 assert.throws(()=>validateCloudflareRuntimeSecrets({...base,KTC_ENVIRONMENT:'prod'}),{code:'CLOUDFLARE_RUNTIME_SECRET_MISSING'});
 assert.throws(()=>validateCloudflareRuntimeSecrets({...base,KTC_ENVIRONMENT:'test',DB_NAME:'worker_management_test'}),{code:'CLOUDFLARE_RUNTIME_SECRET_MISSING'});
});
