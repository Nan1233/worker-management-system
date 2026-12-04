const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
function load(file, stubs, env = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root,file),'utf8'), {
    module, exports: module.exports, require: name => {
      if (!Object.hasOwn(stubs,name)) throw Error('Unexpected dependency '+name);
      return stubs[name];
    }, process: {env}, console: {error(){},log(){}}, setTimeout, clearTimeout
  });
  return module.exports;
}
const codes = ['GC','MAI','DO'];
function setup() {
  const calls = [];
  const assigned = new Set([1]);
  const scope = async actor => actor.role === 'admin' ? {type:'ALL'} : {type:'LIMITED',processIds:assigned};
  const controller = load('controllers/companyExcelDataController.js', {
    '../config/db': {promise:()=>({query:async(sql,params)=>[params.map(code=>({id:codes.indexOf(code)+1}))]})},
    '../services/bulkCompanyExcelDataService': {PROCESS_CODES:codes,loadBulkCompanyReports:async(month,actor,selected)=>{
      calls.push([...selected]); return {processData:Object.fromEntries(selected.map(code=>[code,{reports:[]}])) ,processIds:[],scope:await scope(actor)};
    }},
    '../services/formulaSettingsService': {getSettingsMapsForDates:async dates=>new Map(dates.map(d=>[d,{}]))},
    '../services/companySubmissionTimestamps': {attachSubmissionTimestamps:async()=>{}},
    '../services/processAuthorizationService': {getActorProcessScope:scope,assertProcessesScope:async(actor,ids)=>{
      if(ids.some(id=>!assigned.has(id))) throw Object.assign(Error('forbidden'),{status:403});
    }}
  });
  async function request(query,user={id:1,role:'admin'}) {
    const res={statusCode:200,status(n){this.statusCode=n;return this},json(body){this.body=body;return this}};
    await controller.get({query:{date:'2026-12-01',...query},user},res);
    return res;
  }
  return {request,calls,assigned};
}
test('scoped and full exports are separate snapshots and preserve full output',async()=>{
  const {request,calls}=setup();
  let r=await request({process_codes:'MAI'});
  assert.equal(r.statusCode,200);assert.equal(r.body.data.partialProcessData,true);
  assert.deepEqual(Object.keys(r.body.data.processes),['MAI']);
  r=await request({});assert.equal(r.body.data.partialProcessData,false);
  assert.equal(r.body.data.expectedFileCount,4);
  assert.deepEqual(Object.keys(r.body.data.processes),codes);
  await request({process_codes:'MAI'});assert.equal(calls.length,2);
});
test('limited manager may export assigned process only and revoked scope cannot use cache',async()=>{
  const {request,calls,assigned}=setup();const manager={id:2,role:'manager'};
  assert.equal((await request({process_codes:'GC'},manager)).statusCode,200);
  assert.equal((await request({process_codes:'MAI'},manager)).statusCode,403);
  assert.equal((await request({},manager)).statusCode,403);
  assigned.clear();
  assert.equal((await request({process_codes:'GC'},manager)).statusCode,403);
  assert.equal(calls.length,1);
});
test('invalid process codes never reach SQL loader',async()=>{
  const {request,calls}=setup();
  for(const value of ['', 'GC,UNKNOWN', 'GC;DROP TABLE users']) assert.equal((await request({process_codes:value})).statusCode,400);
  assert.equal(calls.length,0);
});
test('Worker schema probes do not share pending query promises and cache resolved result',async()=>{
  const pending=[];
  const svc=load('services/schemaCompatibilityService.js',{'../config/db':{promise:()=>({query:()=>new Promise(resolve=>pending.push(resolve))})}},{KTC_CLOUDFLARE_WORKER:'true'});
  const a=svc.hasColumn('user_sessions','last_heartbeat_at');
  const b=svc.hasColumn('user_sessions','last_heartbeat_at');
  assert.equal(pending.length,2);
  pending.forEach(resolve=>resolve([[{found:1}]]));
  assert.equal(await a,true);assert.equal(await b,true);
  assert.equal(await svc.hasColumn('user_sessions','last_heartbeat_at'),true);
  assert.equal(pending.length,2);
});
