'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {validateTarget, verifyIdentity, MARKER, TABLE, assertRuntime, runInitializer} = require('./integration/disposableGuard.cjs');
const config = {KTC_IT_DB_HOST:'127.0.0.1',KTC_IT_DB_NAME:'ktc_it_gc02',KTC_IT_DB_USER:'fixture'};
test('disposable target requires numeric loopback, test schema and no URL fallback', () => {
  assert.equal(validateTarget(config).database,'ktc_it_gc02');
  for(const override of [{KTC_IT_DB_HOST:'remote.example'},{KTC_IT_DB_NAME:'worker_management'},{DATABASE_URL:'mysql://remote.example/db'},{KTC_IT_DB_PORT:'bad'},{KTC_IT_DB_HOST:''}]) assert.throws(()=>validateTarget({...config,...override}));
});
function fake({db='ktc_it_gc02',tables=[],marker=[]}={}) {
  const calls=[];
  return {calls,async query(sql){calls.push(sql);if(sql.startsWith('SELECT DATABASE'))return [[{db}]];if(sql.includes('information_schema'))return [tables.map(name=>({name}))];if(sql.startsWith('CREATE TABLE')){tables.push(TABLE);return [];}if(sql.startsWith('SELECT id'))return [marker];throw Error('Unexpected SQL');},async execute(sql,args){calls.push(sql);marker=[{id:1,purpose:args[0]}];},async end(){calls.push('END');}};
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
function setup(connection=fake()) {
 const target=validateTarget(config);
 const env={...config,DB_HOST:target.host,DB_PORT:String(target.port),DB_NAME:target.database,DB_USER:target.user,DB_PASSWORD:target.password,DB_SSL:'false',NODE_ENV:'test',KTC_CLOUDFLARE_WORKER:'false',TIDB_DATABASE_URL:'',TIDB_URL:'',DATABASE_URL:'',DB_URL:''};
 return {env,target,runtime:{},connect:async options=>{assert.equal(options.database,target.database);assert.equal(options.host,target.host);return connection;}};
}
test('custom initializer receives verified connection and bootstrap marker',async()=>{
 const c=fake();let called=0;
 await runInitializer({...setup(c),initialize:async connection=>{assert.equal(connection,c);await verifyIdentity(connection,config.KTC_IT_DB_NAME);called++;}});
 assert.equal(called,1);assert.equal(c.calls.at(-1),'END');
});
test('invalid identity prevents custom initializer and closes connection',async()=>{
 const c=fake({tables:['users']});let called=false;
 await assert.rejects(runInitializer({...setup(c),initialize:async()=>{called=true;}}),/marker missing/);
 assert.equal(called,false);assert.ok(c.calls.every(sql=>sql.startsWith('SELECT')||sql==='END'));
});
test('remote configuration prevents even opening a connection',async()=>{
 const args=setup();args.env.KTC_IT_DB_HOST='remote.example';let connected=false;
 await assert.rejects(runInitializer({...args,connect:async()=>{connected=true;},initialize:async()=>assert.fail()}));
 assert.equal(connected,false);
});
test('post-initializer drift and Cloudflare global flags fail closed',async()=>{
 for(const mutate of [a=>{a.env.DB_HOST='remote.example';},a=>{a.env.KTC_CLOUDFLARE_WORKER='true';},a=>{a.runtime.__KTC_CLOUDFLARE_WORKER=true;},a=>{a.env.DATABASE_URL='mysql://remote.example/db';},a=>{delete a.env.KTC_CLOUDFLARE_WORKER;}]){
  const args=setup();await assert.rejects(runInitializer({...args,initialize:async()=>mutate(args)}));
 }
});
test('pinned dotenv keys cannot be supplied by default non-overriding load',()=>{
 const args=setup();const values={DB_HOST:'remote.example',DB_NAME:'worker_management',KTC_CLOUDFLARE_WORKER:'true',TIDB_DATABASE_URL:'mysql://remote.example/db'};
 for(const [k,v] of Object.entries(values))if(!Object.hasOwn(args.env,k))args.env[k]=v;
 assert.doesNotThrow(()=>assertRuntime(args.env,args.target,args.runtime));
});
