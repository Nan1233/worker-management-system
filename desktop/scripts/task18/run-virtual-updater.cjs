'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
function verify(result,root){
 assert.ifError(result.error);
 assert.equal(result.signal,null,'child terminated by signal');
 assert.equal(result.status,0,'Electron exit code '+result.status);
 const reports=(result.stdout||'').split(/\r?\n/).flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}});
 const accepted=reports.filter(r=>r.status==='SIMULATED_SERVICE_PASS'&&r.cleanup==='PASS');
 assert.equal(accepted.length,1,'missing or duplicate final PASS');
 assert.equal(fs.existsSync(root),false,'scratch directory still exists after process exit');
 return accepted[0];
}
if(require.main===module){
 const root=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'ktc-updater-'));
 try{
  const result=spawnSync(require('electron'),[path.join(__dirname,'virtual-updater.cjs')],{encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024,env:{...process.env,KTC_TASK18_UPDATER_SCRATCH:root}});
  if(result.stdout)process.stdout.write(result.stdout);if(result.stderr)process.stderr.write(result.stderr);
  const report=verify(result,root);
  console.log('TASK18_UPDATER_EXIT_AND_CLEANUP_VERIFIED '+JSON.stringify(report));
 }catch(e){console.error(e);process.exitCode=1;}
 finally{if(fs.existsSync(root)){try{fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:150});}catch(e){console.error(e);process.exitCode=1;}}}
}
module.exports={verify};
