'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{randomBytes}=require('node:crypto');
const {createAcceptance,requested}=require('../electron/task18Acceptance.cjs');
test('persistent acceptance is explicit and distinct; normal packages cannot opt in',()=>{
 const session=randomBytes(16).toString('hex');
 assert.throws(()=>requested({}, {KTC_TASK18_SESSION:session},true));
 assert.throws(()=>requested({ktcTask18Package:true,ktcAcceptanceProfile:true,ktcDeploymentEnvironment:'acceptance',ktcTask18Schema:1},{},true));
 assert.equal(requested({ktcTask18Package:true,ktcAcceptanceProfile:true,ktcDeploymentEnvironment:'acceptance',ktcTask18Schema:1},{KTC_TASK18_SESSION:session,KTC_TASK18_RUNTIME_TEST:'1',KTC_TASK18_PHASE:'initial'},true),true);
});
test('restart retains DB identity; concurrent open blocked; portable separate',async()=>{
 const session=randomBytes(16).toString('hex'),opts={persistent:true,kind:'setup',session};
 const a=createAcceptance(opts);let b,c;
 try{
  assert.throws(()=>createAcceptance(opts));
  await a.listen();await a.close();
  b=createAcceptance({...opts,phase:'restart'});assert.equal(b.identity.id,a.identity.id);assert.equal(b.existing,true);assert.equal(b.assertDatabase(),true);
  c=createAcceptance({...opts,kind:'portable'});assert.notEqual(c.identity.id,b.identity.id);assert.notEqual(c.root,b.root);
 }finally{await a.close();if(b)await b.close();if(c)await c.close();fs.rmSync(a.root,{recursive:true,force:true});if(c)fs.rmSync(c.root,{recursive:true,force:true});}
});
