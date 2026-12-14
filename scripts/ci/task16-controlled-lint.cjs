'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const modes=['off','2','auto'];
// Counterbalanced order; each mode occupies each position once.
const orders=[['off','2','auto'],['2','auto','off'],['auto','off','2']];
function canonical(results,cwd){
 assert.ok(Array.isArray(results)&&results.length>0,'empty lint result');
 const seen=new Set();
 return results.map(r=>{
  const file=path.relative(cwd,r.filePath);
  assert.ok(file&&!file.startsWith('..')&&!path.isAbsolute(file));
  assert.ok(!seen.has(file),'duplicate file '+file);seen.add(file);
  const messages=r.messages.map(m=>({ruleId:m.ruleId??null,severity:m.severity,message:m.message,line:m.line??null,column:m.column??null,endLine:m.endLine??null,endColumn:m.endColumn??null,fatal:m.fatal??false,messageId:m.messageId??null})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {file,messages,errorCount:r.errorCount,warningCount:r.warningCount,fatalErrorCount:r.fatalErrorCount,suppressedMessages:r.suppressedMessages??[]};
 }).sort((a,b)=>a.file.localeCompare(b.file));
}
function compare(a,b){assert.deepEqual(b,a,'lint diagnostics or file scope differs');}
function run(root,out,mode,index){
 const prefix=path.join(out,'run-'+index+'-'+mode);
 const env={...process.env,SCOPE_BACKEND:'true',SCOPE_FRONTEND:'true',SCOPE_DESKTOP:'true',CACHE_BACKEND:'true',CACHE_FRONTEND:'true',CACHE_DESKTOP:'true',GITHUB_STEP_SUMMARY:prefix+'.summary',KTC_AB_LINT_MODE:mode,KTC_AB_LINT_JSON:prefix+'.json',KTC_AB_LINT_RESOURCE:prefix+'.resource'};
 // Cold typecheck each time, same installed dependencies. Never retain results.
 for(const dir of ['frontend/node_modules/.tmp','frontend/node_modules/.cache'])fs.rmSync(path.join(root,dir),{recursive:true,force:true});
 const begin=performance.now();
 const proc=spawnSync('/usr/bin/time',['-v','-o',prefix+'.full-resource','bash','scripts/ci/rc-fast-feedback.sh'],{cwd:root,env,encoding:'utf8',maxBuffer:32*1024*1024});
 const wallMs=performance.now()-begin;
 fs.writeFileSync(prefix+'.log',(proc.stdout??'')+(proc.stderr??''));
 const lanes=[...(proc.stdout??'').matchAll(/CI_END (\S+) exit=(\d+) duration_s=(\d+)/g)].map(m=>({name:m[1],exit:Number(m[2]),seconds:Number(m[3])}));
 const lint=JSON.parse(fs.readFileSync(prefix+'.json','utf8'));
 const normalized=canonical(lint,path.join(root,'frontend'));
 const lintResource=fs.readFileSync(prefix+'.resource','utf8');
 const fullResource=fs.readFileSync(prefix+'.full-resource','utf8');
 const summary={mode,index,wallMs,exit:proc.status,lanes,files:normalized.length,errors:normalized.reduce((s,r)=>s+r.errorCount,0),warnings:normalized.reduce((s,r)=>s+r.warningCount,0),lintResource,fullResource};
 console.log('KTC_AB_RESULT '+JSON.stringify(summary));
 return {summary,normalized};
}
function main(){
 const root=process.cwd(),out=path.resolve(process.argv[2]);fs.mkdirSync(out,{recursive:true});
 const results=[];let baseline=null;let parity=true;let error=null;
 // One unmeasured full warm-up per mode would bias total runtime; instead
 // warm installed dependencies with a single A0 pass, retain its evidence.
 try{
  for(const [i,mode] of ['off',...orders.flat()].entries()){
   const result=run(root,out,mode,i);results.push(result.summary);
   if(i===0)baseline=result.normalized;
   try{compare(baseline,result.normalized);}catch(e){parity=false;console.error('KTC_AB_PARITY_FAIL '+mode+' '+i);}
   if(result.summary.exit!==0||result.summary.lanes.some(l=>l.exit!==0)||result.summary.lanes.length!==6)parity=false;
  }
 }catch(e){error=String(e);parity=false;console.error(error);}
 fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify({warmup:results[0],measured:results.slice(1),parity,error},null,2));
 if(!parity)process.exitCode=1;
}
if(require.main===module)main();
module.exports={canonical,compare,orders,modes};
