'use strict';
const fs=require('node:fs');
const path=require('node:path');
async function main(){
 if(process.env.KTC_LOAD_CONFIRM!=='ISOLATED_TEST_ONLY')throw Error('Isolation confirmation required');
 const dir=process.argv[2];if(!dir)throw Error('Private fixture directory required');
 const fixture=JSON.parse(fs.readFileSync(path.join(dir,'fixture.json')));
 const base=new URL(process.env.KTC_LOAD_ORIGIN||'http://127.0.0.1:19080');
 if(base.origin!=='http://127.0.0.1:19080')throw Error('Local fixture backend required');
 for(const [name,accounts,access_type] of [['workers',fixture.workers,'worker'],['admins',fixture.admins,'management']]){
 const tokens=[];
 for(const account of accounts){
 const r=await fetch(base.origin+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:account.username,password:account.password,access_type}),redirect:'error',signal:AbortSignal.timeout(15000)});
 const b=await r.json();const token=b.accessToken||b.token;
 if(!r.ok||typeof token!=='string')throw Error('Fixture login failed '+name+' #'+(tokens.length+1)+' HTTP '+r.status);
 tokens.push(token);
 }
 fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(tokens),{flag:'wx',mode:0o600});
 console.log('Authenticated '+tokens.length+' synthetic '+name);
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
