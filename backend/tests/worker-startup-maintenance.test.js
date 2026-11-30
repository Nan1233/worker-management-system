'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../server.js'),'utf8');
test('Worker startup retains database, schema and Excel recovery before readiness',()=>{
 const body=source.slice(source.indexOf('async function initializeRuntime()'),source.indexOf('async function start()'));
 assert.match(body,/await db\.testConnection\(\)/);
 assert.match(body,/await assertDatabaseSchemaReady\(\)/);
 assert.match(body,/const fastStartup = isCloudflareWorker && process.env.KTC_ENVIRONMENT === "test"/);
 assert.match(body,/if \(fastStartup\) \{[^}]*await assertDatabaseSchemaReady\(\{ startupOnly: true \}\)/);
 assert.match(body,/await excelExportJobQueue\.initialize\(\); runtimeReadiness\.ready = true/);
 assert.match(body,/if \(!isCloudflareWorker\) \{ startDatabaseKeepAlive\(\); void warmFrequentlyUsedMasterData\(\); void logProductionIndexAudit\(db\); startProductionIndexAuditScheduler\(db\); \}/);
 assert.doesNotMatch(body,/createRuntimeInitializationGate/);
});
test('machine, standard and defect controllers populate caches on demand',()=>{
 for(const name of ['machineController','productStandardController','defectController']){
  const code=fs.readFileSync(path.join(__dirname,'../controllers',name+'.js'),'utf8');
  assert.match(code,/await getOrLoadMasterData\(/);
 }
});
