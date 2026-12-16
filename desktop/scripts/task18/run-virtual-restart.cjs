'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const session=crypto.randomBytes(16).toString('hex'),root=path.join(fs.realpathSync.native(os.tmpdir()),'ktc-task18-source-restart-'+session);
try{
 assert.equal(fs.existsSync(root),false);const reports=[];
 for(const phase of ['initial','restart']){
  const r=spawnSync(process.argv[2],['.'],{cwd:path.resolve(__dirname,'../..'),env:{...process.env,KTC_TASK18_ACCEPTANCE:'1',KTC_TASK18_RUNTIME_TEST:'1',KTC_TASK18_SOURCE_RESTART:session+':'+phase},encoding:'utf8',timeout:150000,maxBuffer:8*1024*1024});
  console.log(r.stdout||'');console.error(r.stderr||'');assert.ifError(r.error);assert.equal(r.status,0);assert.equal(r.signal,null);
  const matches=(r.stdout||'').split(/\r?\n/).flatMap(l=>{try{return [JSON.parse(l)];}catch{return [];}}).filter(x=>x.scope==='ACTUAL_SOURCE_RESTART'&&x.status==='PASS');assert.equal(matches.length,1);assert.equal(matches[0].phase,phase);reports.push(matches[0]);
 }
 assert.notEqual(reports[0].pid,reports[1].pid);assert.equal(reports[0].identity,reports[1].identity);
 fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:150});assert.equal(fs.existsSync(root),false);console.log('TASK18_TWO_PROCESS_RESTART_PASS '+JSON.stringify(reports));
}catch(e){console.error(e);process.exitCode=1;}finally{if(fs.existsSync(root))fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:150});}
