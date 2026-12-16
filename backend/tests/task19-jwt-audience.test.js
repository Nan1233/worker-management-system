'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken');
const {deploymentAudience,accessSignOptions,accessVerifyOptions}=require('../config/authAudience.cjs');
const secret='synthetic-only-not-a-real-key-123456789';
const env=(environment)=>({KTC_ENVIRONMENT:environment,NODE_ENV:'production'});
test('both deployed JWT audiences reject cross-environment and missing-audience legacy tokens',()=>{
 for(const [source,target] of [['test','main'],['main','test'],['production','test'],['test','production']]){
  const token=jwt.sign({id:17},secret,{algorithm:'HS256',...accessSignOptions(env(source))});
  assert.equal(jwt.verify(token,secret,accessVerifyOptions(env(source))).id,17);
  assert.throws(()=>jwt.verify(token,secret,accessVerifyOptions(env(target))),{name:'JsonWebTokenError'});
  const legacy=jwt.sign({id:17},secret,{algorithm:'HS256'});
  assert.throws(()=>jwt.verify(legacy,secret,accessVerifyOptions(env(target))),{name:'JsonWebTokenError'});
 }
});
test('deployed unknown environment fails closed, local explicitly allowed only outside production',()=>{
 for(const value of ['','prod','unknown'])assert.throws(()=>deploymentAudience(env(value)),{code:'AUTH_ENVIRONMENT_INVALID'});
 assert.equal(deploymentAudience({KTC_ENVIRONMENT:'local',NODE_ENV:'test'}),null);
 assert.throws(()=>deploymentAudience({KTC_ENVIRONMENT:'local',NODE_ENV:'production'}),{code:'AUTH_ENVIRONMENT_INVALID'});
});
