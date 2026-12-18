'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBrowserV6DataHandler } = require('../services/browserV6DataHandler');
const codes = ['CAN','EP','XLBV','GC','MAI','DO','K1','K2','SX3','CVK'];
async function invoke(options = {}) {
  const actor = {id:7,role:'admin_ops'};
  const code = options.code || 'GC';
  const calls = [];
  const handler = createBrowserV6DataHandler({
    codes,
    query: async (sql, params) => {calls.push('query'); return options.duplicate && params[0] === code ? [{id:1},{id:2}] : [{id:1,process_code:code}];},
    assertAccess: async (user,id) => {calls.push('scope'); assert.equal(user,actor); assert.equal(id,1); if(options.deny) throw Object.assign(new Error('denied'),{status:403});},
    buildData: async (month,user,selected) => {calls.push('build'); assert.equal(user,actor); assert.deepEqual(selected,[code]); return {yearMonth:month,dataSource:'tidb.production_reports.approved',partialProcessData:true,selectedProcessCodes:selected,processes:{[code]:{processId:1,reports:[]},...(options.leak?{OTHER:{}}:{})}};}
  });
  const res = {setHeader(k,v){this.cache=v;},status(n){this.code=n;return this;},json(body){this.body=body;return this;}};
  await handler({user:options.unauth?null:actor,body:options.body || {yearMonth:'2026-12',processId:1}},res,e=>{res.code=e.status||500;});
  return {res,calls};
}
test('all ten scoped processes preserve actor and fresh approved payload',async()=>{for(const code of codes){const {res,calls}=await invoke({code});assert.equal(res.code,200);assert.equal(res.cache,'private, no-store');assert.deepEqual(calls,['scope','query','query','build']);}});
test('unauthenticated, invalid month and scope denial never query or build',async()=>{for(const [options,status,calls] of [[{unauth:true},401,[]],[{body:{yearMonth:'2026-13',processId:1}},400,[]],[{deny:true},403,['scope']]]){const result=await invoke(options);assert.equal(result.res.code,status);assert.deepEqual(result.calls,calls);}});
test('ambiguous identity and cross-process payload fail closed',async()=>{for(const options of [{duplicate:true},{leak:true}]){const {res,calls}=await invoke(options);assert.equal(res.code,409);if(options.duplicate)assert.ok(!calls.includes('build'));}});
