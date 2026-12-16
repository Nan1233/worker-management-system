'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const saved={...process.env};
function token(env,secret){return env+'.'+crypto.createHmac('sha256',secret).update('ios-profile:'+env).digest('hex')}
function fresh(env,secret){process.env.KTC_ENVIRONMENT=env;process.env.KTC_MOBILE_QR_SECRET=secret;delete require.cache[require.resolve('../controllers/mobileProfileController')];return require('../controllers/mobileProfileController')._test;}
test.after(()=>{process.env=saved});
test('mobile QR credentials are environment-bound and cross-environment/legacy credentials fail closed before delivery',()=>{
 const secret='synthetic-mobile-secret-12345678901234567890';
 for(const [source,target] of [['test','main'],['main','test'],['production','test']]){
  const api=fresh(target,secret);assert.equal(api.expectedMobileCredential({query:{credential:token(target,secret)}}),target);
  for(const credential of [token(source,secret),'legacy-qr-value','']) assert.throws(()=>api.expectedMobileCredential({query:{credential}}),e=>e.code==='MOBILE_CREDENTIAL_ENVIRONMENT_MISMATCH');
 }
});
test('mobile QR fails closed for missing/unknown environment or weak/missing secret',()=>{
 const secret='synthetic-mobile-secret-12345678901234567890';
 for(const env of ['', 'prod','local']) assert.throws(()=>fresh(env,secret).expectedMobileCredential({query:{credential:'x'}}),e=>e.code==='MOBILE_CREDENTIAL_ENVIRONMENT_INVALID');
 assert.throws(()=>fresh('test','short').expectedMobileCredential({query:{credential:'x'}}),e=>e.code==='MOBILE_CREDENTIAL_UNAVAILABLE');
});
