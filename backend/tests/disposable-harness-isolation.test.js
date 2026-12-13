'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {validateTarget, verifyIdentity, MARKER, TABLE} = require('./integration/disposableGuard.cjs');
const config = {KTC_IT_DB_HOST:'127.0.0.1',KTC_IT_DB_NAME:'ktc_it_gc02',KTC_IT_DB_USER:'fixture'};
test('disposable target requires numeric loopback, test schema and no URL fallback', () => {
  assert.equal(validateTarget(config).database,'ktc_it_gc02');
  for(const override of [{KTC_IT_DB_HOST:'remote.example'},{KTC_IT_DB_NAME:'worker_management'},{DATABASE_URL:'mysql://remote.example/db'},{KTC_IT_DB_PORT:'bad'},{KTC_IT_DB_HOST:''}]) assert.throws(()=>validateTarget({...config,...override}));
});
function fake({db='ktc_it_gc02',tables=[],marker=[]}={}) {
  const calls=[];
  return {calls,async query(sql){calls.push(sql);if(sql.startsWith('SELECT DATABASE'))return [[{db}]];if(sql.includes('information_schema'))return [tables.map(name=>({name}))];if(sql.startsWith('CREATE TABLE'))return [];if(sql.startsWith('SELECT id'))return [marker];throw Error('Unexpected SQL');},async execute(sql,args){calls.push(sql);marker=[{id:1,purpose:args[0]}];}};
}
test('empty local fixture bootstraps marker; marked fixture can be reused',async()=>{
 const c=fake();assert.deepEqual(await verifyIdentity(c,config.KTC_IT_DB_NAME,true),[]);
 const d=fake({tables:[TABLE,'users'],marker:[{id:1,purpose:MARKER}]});assert.deepEqual(await verifyIdentity(d,config.KTC_IT_DB_NAME),[{name:'users'}]);
});
test('wrong identity, missing or invalid marker fail before mutation',async()=>{
 for(const c of [fake({db:'worker_management'}),fake({tables:['users']}),fake({tables:[TABLE],marker:[{id:1,purpose:'wrong'}]})]){
  await assert.rejects(verifyIdentity(c,config.KTC_IT_DB_NAME,true));
  assert.ok(c.calls.every(sql=>sql.startsWith('SELECT')));
 }
 await assert.rejects(verifyIdentity(fake(),config.KTC_IT_DB_NAME));
});
