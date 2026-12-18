'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createBrowserV6TemplateHandler,TEMPLATE_BY_PROCESS}=require('../services/browserV6TemplateHandler');
async function invoke({code='GC',name=TEMPLATE_BY_PROCESS[code],user={id:1},deny=false,duplicate=false,bytes=Uint8Array.from([80,75,3,4])}={}){
 let reads=0,queries=0,status,body,error;const headers={};
 const res={setHeader:(k,v)=>headers[k]=v,status(n){status=n;return this;},json(v){body=v;},send(v){body=v;}};
 const handler=createBrowserV6TemplateHandler({query:async()=>++queries===1?[{id:1,process_code:code}]:duplicate?[{id:1},{id:2}]:[{id:1}],assertAccess:async()=>{if(deny)throw Error('scope denied');},readTemplate:async()=>{reads++;return bytes;}});
 await handler({user,body:{processId:1,name}},res,e=>error=e);
 return {reads,queries,status,body,error,headers};
}
test('private templates are scoped for every process',async()=>{
 for(const code of Object.keys(TEMPLATE_BY_PROCESS)){
  const r=await invoke({code});assert.equal(r.status,200);assert.equal(r.reads,1);assert.equal(r.headers['Cache-Control'],'private, no-store');
 }
});
test('template endpoint fails closed before reading bytes',async()=>{
 for(const [args,status] of [[{user:null},401],[{name:'../Workbook1.xlsx'},400],[{name:'03_MAU_KIEM_1.xlsx'},403],[{duplicate:true},409]]){
  const r=await invoke(args);assert.equal(r.status,status);assert.equal(r.reads,0);
 }
 const denied=await invoke({deny:true});assert.match(denied.error.message,/scope denied/);assert.equal(denied.queries,0);assert.equal(denied.reads,0);
 assert.equal((await invoke({bytes:null})).status,503);
 assert.equal((await invoke({bytes:Uint8Array.of(1)})).status,503);
});
