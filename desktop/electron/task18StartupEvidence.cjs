'use strict';
// Dedicated package diagnostics only; never read tokens or dump environment.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
function create(pkg,env,packaged){
 if(!packaged||pkg.ktcTask18Package!==true||pkg.ktcAcceptanceProfile!==true||pkg.ktcDeploymentEnvironment!=='acceptance'||env.KTC_TASK18_RUNTIME_TEST!=='1'||!/^[a-f0-9]{32}$/.test(env.KTC_TASK18_SESSION||'')||!['initial','restart','upgrade','failed-upgrade','rollback'].includes(env.KTC_TASK18_PHASE))return null;
 const temp=fs.realpathSync.native(os.tmpdir());
 if(!path.isAbsolute(temp)||/^[/\\]{2}/.test(temp)||(process.platform==='win32'&&path.parse(temp).root.toLowerCase()!==path.parse(env.SystemRoot||'C:\\Windows').root.toLowerCase()))throw Error('unsafe diagnostics temp');
 const kind=env.PORTABLE_EXECUTABLE_FILE?'portable':'setup';
 const file=path.join(temp,'ktc-task18-startup-'+kind+'-'+env.KTC_TASK18_SESSION+'-'+env.KTC_TASK18_PHASE+'.jsonl');
 const fd=fs.openSync(file,'wx',0o600);
 const mark=(stage,error)=>{const row={stage,pid:process.pid,kind,phase:env.KTC_TASK18_PHASE,version:pkg.version};
 if(error){row.error=String(error.message||error).replace(/Bearer\s+\S+|task18-[a-f0-9-]{36}|eyJ[\w.-]+/gi,'[REDACTED]').slice(0,1000);row.code=String(error.code||'').slice(0,100);}
 fs.writeSync(fd,JSON.stringify(row)+'\n');fs.fsyncSync(fd);};
 process.once('exit',()=>{try{fs.closeSync(fd);}catch{}});
 return mark;
}
module.exports={create};
