const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {assertActorProcessAccess}=require('../services/processAuthorizationService');
const {createBrowserV6DataHandler}=require('../services/browserV6DataHandler');
const {createBrowserV6TemplateHandler}=require('../services/browserV6TemplateHandler');
test('HTTP admin_ops scoped data and templates with real authorization service',async()=>{
 const app=express();app.use(express.json());
 let builds=0,reads=0;
 const assertAccess=(actor,id,options)=>assertActorProcessAccess(actor,id,{...options,executor:{query:async(sql,params)=>{assert.match(sql,/manager_processes/);return params[0]===7&&params[1]===1?[{ok:1}]:[];}}});
 const query=async(sql)=>sql.includes('process_code FROM')?[{id:1,process_code:'GC'}]:[{id:1}];
 app.use((req,res,next)=>{if(req.get('Authorization')==='Bearer fixture')req.user={id:7,role:'admin_ops'};next();});
 app.post('/data',createBrowserV6DataHandler({query,assertAccess,codes:['GC'],buildData:async(month,actor,codes)=>{builds++;return {yearMonth:month,dataSource:'tidb.production_reports.approved',partialProcessData:true,selectedProcessCodes:codes,processes:{GC:{processId:1,reports:[]}}};}}));
 app.post('/template',createBrowserV6TemplateHandler({query,assertAccess,readTemplate:async()=>{reads++;return Uint8Array.of(80,75,3,4);}}));
 app.use((err,req,res,next)=>res.status(err.statusCode||500).json({code:err.code}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
 const post=(path,body,auth=true)=>fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer fixture'}:{})},body:JSON.stringify(body)});
 for(const [path,body] of [['/data',{yearMonth:'2026-12'}],['/template',{name:'Workbook1.xlsx'}]]){
 assert.equal((await post(path,{...body,processId:1},false)).status,401);
 assert.equal((await post(path,{...body,processId:2})).status,403);
 const ok=await post(path,{...body,processId:1});assert.equal(ok.status,200);assert.equal(ok.headers.get('cache-control'),'private, no-store');await ok.arrayBuffer();
 }
 assert.equal(builds,1);assert.equal(reads,1);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
