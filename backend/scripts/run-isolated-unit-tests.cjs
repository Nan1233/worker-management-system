'use strict';
// Local unit-test runner only. Not an integration or production smoke runner.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const testDir = path.join(root, 'tests');
const requested = process.argv.slice(2);
const discovered = fs.readdirSync(testDir).filter(name => /\.test\.(js|cjs)$/.test(name)).sort();
// These integration tests inject fake query executors; keep them in the isolated suite.
const fakeIntegrationFiles = new Set([
  'approved-machine-copy-real-mapping-integration.test.js',
  'current-worker-profile.integration.test.js',
  'machine-line-validation.integration.test.js'
]);
// Unknown integration filenames remain excluded until explicitly reviewed.
const integrationFiles = discovered.filter(name => /(?:[.-]integration)\.test\.(js|cjs)$/.test(name) && !fakeIntegrationFiles.has(name));
const files = discovered.filter(name => !integrationFiles.includes(name));
if (requested.some(name => integrationFiles.includes(name))) throw new Error('Integration tests require a separate explicitly authorized local SQL environment');
console.log('Integration files NOT RUN: '+JSON.stringify(integrationFiles));
if (requested.some(name => !files.includes(name))) throw new Error('Unknown unit test filename');
const selected = requested.length ? [...new Set(requested)] : files;
if (!selected.length) throw new Error('No unit test files selected');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc-backend-tests-'));
const url = 'mysql://ktc_test:local_test_only@127.0.0.1:1/ktc_local_test';
const env = { ...process.env,
  CI:'true', NODE_ENV:'test', KTC_ENVIRONMENT:'test',
  DB_HOST:'127.0.0.1', DB_PORT:'1', DB_USER:'ktc_test', DB_PASSWORD:'local_test_only', DB_NAME:'ktc_local_test',
  DB_SSL:'false', DB_CONNECT_TIMEOUT:'1000', DB_SSL_CA:'',
  TIDB_HOST:'127.0.0.1', TIDB_PORT:'1', TIDB_USER:'ktc_test', TIDB_PASSWORD:'local_test_only', TIDB_DATABASE:'ktc_local_test',
  TIDB_DATABASE_URL:url, TIDB_URL:url, DATABASE_URL:url, DB_URL:url,
  KTC_CLOUDFLARE_WORKER:'false', KTC_RUN_MASTER_DATA_BOOTSTRAP:'false',
  KTC_RUN_BUILD_DB_MIGRATIONS:'false', KTC_RUN_KQD_REPAIR:'false',
  ENABLE_GOOGLE_SHEET_SYNC:'false', KTC_AUTO_EXCEL_SYNC:'false',
  KTC_GIA_CONG_SAMPLE_MIRROR:'0', KTC_EXPORT_ROOT:path.join(output,'Excel')
};
delete env.NODE_OPTIONS;
const results = [];
for (const [index, file] of selected.entries()) {
  process.stdout.write('['+(index+1)+'/'+selected.length+'] '+file+' ... ');
  const run = spawnSync(process.execPath, ['--require',path.join(__dirname,'unit-test-network-guard.cjs'),'--test','--test-reporter=tap','--test-concurrency=1','--test-timeout=60000',path.join(testDir,file)], {
    cwd:root, env, encoding:'utf8', timeout:90000, maxBuffer:16*1024*1024, windowsHide:true
  });
  const stdout = run.stdout || '';
  fs.writeFileSync(path.join(output,file+'.log'), stdout+'\n'+(run.stderr||'')+'\n'+(run.error?.message||''));
  const counts = {};
  for (const key of ['tests','pass','fail','cancelled','skipped','todo']) {
    const match = stdout.match(new RegExp('^# '+key+' (\\d+)\\s*$','m'));
    counts[key] = match ? Number(match[1]) : null;
  }
  const ok = run.status===0 && !run.error && counts.tests>0 && counts.pass>0 && counts.fail===0 && counts.cancelled===0 && counts.skipped===0 && counts.todo===0 && counts.pass===counts.tests;
  results.push({file,ok,status:run.status,signal:run.signal,error:run.error?.code||null,...counts});
  console.log(ok?'PASS':('FAIL / '+(run.error?.code||run.status)));
}
fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify(results,null,2));
console.log('Logs: '+output);
fs.writeFileSync(path.join(output,'integration-not-run.json'),JSON.stringify(integrationFiles.map(file=>({file,status:'NOT_RUN',reason:'Requires separate SQL environment'})),null,2));
console.log('Files passed: '+results.filter(r=>r.ok).length+'/'+results.length);
for(const key of ['tests','pass','fail','cancelled','skipped','todo']) console.log(key+': '+results.reduce((n,r)=>n+(r[key]||0),0));
if(results.some(r=>!r.ok)) process.exitCode=1;
