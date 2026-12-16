'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sessions = require('../services/refreshSessionService');
const {hashRefreshToken} = require('../utils/refreshTokenHash');

test('deployment refresh credentials reject cross-environment and legacy tokens before any database operation', async () => {
 const old=process.env.KTC_ENVIRONMENT;
 try {
  process.env.KTC_ENVIRONMENT='test';
  const token=sessions.generateRefreshToken();
  assert.match(token,/^test\.[0-9a-f]{64}$/);
  let accesses=0;
  const pool={promise(){accesses++;throw new Error('unexpected database access');}};
  process.env.KTC_ENVIRONMENT='production';
  const main=sessions.generateRefreshToken();
  assert.match(main,/^production\.[0-9a-f]{64}$/);
  for(const invalid of [token,'a'.repeat(64)]){
   await assert.rejects(sessions.rotateRefreshToken({refreshToken:invalid},{pool}),{code:'REFRESH_TOKEN_RELOGIN_REQUIRED'});
   assert.deepEqual(await sessions.revokeFamilyByRefreshToken(invalid,{executor:{query(){accesses++;throw new Error('unexpected query');}}}),{found:false,familyId:null});
  }
  assert.equal(accesses,0);
  const captured=[];
  const executor={async query(sql,params){captured.push(params);return [{insertId:1}];}};
  const root=await sessions.createFamilyRoot({user_id:1,refresh_token:main,expires_at:'2099-01-01 00:00:00'},{executor});
  assert.equal(root.refreshToken,main);
  assert.equal(captured[0][1],hashRefreshToken(main));
  assert.notEqual(captured[0][1],main);
  await assert.rejects(sessions.createFamilyRoot({user_id:1,refresh_token:token,expires_at:'2099-01-01 00:00:00'},{executor}),{code:'REFRESH_TOKEN_RELOGIN_REQUIRED'});
  assert.equal(captured.length,1);
  process.env.KTC_ENVIRONMENT='local';
  assert.match(sessions.generateRefreshToken(),/^[0-9a-f]{64}$/);
 }finally{if(old===undefined)delete process.env.KTC_ENVIRONMENT;else process.env.KTC_ENVIRONMENT=old;}
});

test('main and test refresh credentials reject each other before database access', async () => {
 const old=process.env.KTC_ENVIRONMENT;
 try {
  const pool={promise(){throw new Error('unexpected database access');}};
  for(const [from,to] of [['main','test'],['test','main'],['production','main'],['main','production']]){
   process.env.KTC_ENVIRONMENT=from;
   const token=sessions.generateRefreshToken();
   assert.match(token,new RegExp('^'+from+'\\.[0-9a-f]{64}$'));
   process.env.KTC_ENVIRONMENT=to;
   await assert.rejects(sessions.rotateRefreshToken({refreshToken:token},{pool}),{code:'REFRESH_TOKEN_RELOGIN_REQUIRED'});
   assert.deepEqual(await sessions.revokeFamilyByRefreshToken(token,{executor:{query(){throw new Error('unexpected query');}}}),{found:false,familyId:null});
  }
 } finally {if(old===undefined)delete process.env.KTC_ENVIRONMENT;else process.env.KTC_ENVIRONMENT=old;}
});
