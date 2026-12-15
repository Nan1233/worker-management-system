'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const modulePath=require.resolve('../electron/task18StartupEvidence.cjs');
test('ordinary profiles cannot create acceptance diagnostics',()=>{assert.equal(require(modulePath).create({}, {},true),null);});
test('dedicated diagnostics survives immediate process exit and redacts token',()=>{
 const session=crypto.randomBytes(16).toString('hex'),file=path.join(fs.realpathSync.native(os.tmpdir()),'ktc-task18-startup-setup-'+session+'-initial.jsonl');
 try{
 const env={...process.env,KTC_TASK18_RUNTIME_TEST:'1',KTC_TASK18_SESSION:session,KTC_TASK18_PHASE:'initial'};delete env.PORTABLE_EXECUTABLE_FILE;
 const child=spawnSync(process.execPath,['-e',"const mark=require(process.argv[1]).create({ktcTask18Package:true,ktcAcceptanceProfile:true,ktcDeploymentEnvironment:'acceptance',version:'1.9.26'},process.env,true);mark('boot-failed',Error('Bearer example-secret'));process.exit(1)",modulePath],{env});
 assert.equal(child.status,1);const row=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(row.stage,'boot-failed');assert.equal(row.error,'[REDACTED]');assert.equal(row.kind,'setup');
 }finally{fs.rmSync(file,{force:true});}
});
