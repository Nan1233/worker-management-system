const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const ExcelJS = require('exceljs');

const load = Module._load;
Module._load = function(name, ...rest) {
  if (name === '../config/db') return {};
  if (name === '../utils/workerProfileCache') return {clearWorkerProfile(){}};
  if (name === '../utils/authUserCache') return {deleteCachedAuthUser(){}};
  if (name === '../services/refreshSessionService') return {revokeAllUserFamilies(){}};
  return load.call(this,name,...rest);
};
let helpers;
try { helpers = require('../controllers/userControllerExtras')._importTest; }
finally { Module._load = load; }
const {readImportSheet,parseImportRows,planImport} = helpers;
const actor = {role:'manager',id:'90'};
const processes = [{id:1,process_code:'MAI',process_name:'Mài'},{id:2,process_code:'DO',process_name:'Đo'}];
const header = ['ID','Tên đăng nhập','Họ và tên','Vai trò','Mã công nhân','Số điện thoại','Bộ phận','Vị trí','% học việc','Công đoạn','Trạng thái','Mật khẩu'];
function sheet(rows) { const book=new ExcelJS.Workbook(); const sh=book.addWorksheet('NhanSu'); sh.addRow(header); rows.forEach(r=>sh.addRow(r)); return sh; }
function row(id='1',username='w001',code='001',proc='Mài',status='active',training=100) { return [id,username,'Fixture Worker','worker',code,'','Sản xuất','Công nhân',training,proc,status,'']; }
function current(id='1',username='w001',code='001',status='active',training=100) { return {id,username,worker_code:code,worker_id:id,role:'worker',full_name:'Fixture Worker',status,worker_status:status,training_percent:training,phone:null,department:'Sản xuất',position:'Công nhân'}; }
function plan(rows,users=[],assignments=[],scope=[1,2]) {
  const parsed=parseImportRows(sheet(rows),processes,actor);
  assert.deepEqual(parsed.errors,[]);
  return planImport(parsed.rows,users,assignments,[],actor,scope);
}
test('Worker browser XLSX path accepts Vietnamese exported headers and a large roundtrip', async()=>{
  const original=globalThis.__KTC_CLOUDFLARE_WORKER;
  try {
    globalThis.__KTC_CLOUDFLARE_WORKER=true;
    const sh=sheet(Array.from({length:1831},(_,i)=>row(String(i+1),'w'+i,'code'+i)));
    const bytes=await sh.workbook.xlsx.writeBuffer();
    const decoded=await readImportSheet(Buffer.from(bytes).toString('base64'));
    const p=parseImportRows(decoded,processes,actor);
    assert.equal(p.rows.length,1831);assert.deepEqual(p.errors,[]);
  } finally { if(original===undefined)delete globalThis.__KTC_CLOUDFLARE_WORKER;else globalThis.__KTC_CLOUDFLARE_WORKER=original; }
});
test('unchanged inactive and active records do not produce writes, preserving outside scope',()=>{
  const p=plan([row('1','w001','001','Mài','inactive')],[current('1','w001','001','inactive')],[{worker_id:'1',process_id:1},{worker_id:'1',process_id:2}],[1]);
  assert.equal(p.unchanged,1);assert.equal(p.changes.length,0);assert.deepEqual(p.errors,[]);
});
test('new worker blank password permitted and identical duplicate coalesced',()=>{
  const r=row('','w002','002','Mài','active',70);
  const p=plan([r,r]);assert.equal(p.changes.length,1);assert.equal(p.duplicates,1);assert.deepEqual(p.errors,[]);
  assert.equal(p.changes[0].password,'');assert.equal(p.changes[0].worker.training_percent,70);
});
test('legacy case-distinct identities use stable IDs and are not merged',()=>{
  const p=plan([row('1','ABC','001'),row('2','abc','002')],[current('1','ABC','001'),current('2','abc','002')],[{worker_id:'1',process_id:1},{worker_id:'2',process_id:1}]);
  assert.equal(p.unchanged,2);assert.deepEqual(p.errors,[]);
});
test('conflicting duplicates and unknown IDs fail before writes',()=>{
  const p=plan([row('1','w001','001','Mài','active',70),row('1','w001','001','Mài','active',80),row('999','x','999')],[current()],[{worker_id:'1',process_id:1}]);
  assert.equal(p.errors.length,2);
});
test('unidentified ambiguous account, cross-scope and unknown process fail closed',()=>{
  assert.equal(plan([row('','w001','different')],[current()],[{worker_id:'1',process_id:1}]).errors.length,1);
  assert.equal(plan([row('1','w001','001','Đo')],[current()],[{worker_id:'1',process_id:1}],[1]).errors.length,1);
  const p=parseImportRows(sheet([row('1','w001','001','Mài, nonexistent')]),processes,actor);
  assert.equal(p.errors.length,1);
});
test('manager cannot silently alter shared global identity or remove outside assignment',()=>{
  const p=plan([row('1','w001','001','Mài','inactive')],[current()],[{worker_id:'1',process_id:1},{worker_id:'1',process_id:2}],[1]);
  assert.equal(p.errors.length,1);
});
test('explicit parameter placeholders rather than mysql2 nested array syntax',()=>{
  const source=require('node:fs').readFileSync(require.resolve('../services/userProcessAssignmentService'),'utf8');
  assert.doesNotMatch(source,/INSERT INTO (worker_processes|manager_processes).*VALUES \?['"]/);
  assert.match(source,/processIds\.flatMap/);
});

async function runController(rows, options={}) {
  const events=[]; let nextId=100;
  const connection={
    async beginTransaction(){events.push('begin')},
    async commit(){events.push('commit')},
    async rollback(){events.push('rollback')},
    async release(){events.push('release')},
    async query(sql,params=[]){
      events.push({sql,params});
      if(sql.startsWith('SELECT id,process_code'))return[processes];
      if(sql.startsWith('SELECT u.id,u.username'))return[options.users||[]];
      if(sql.startsWith('SELECT worker_id'))return[options.assignments||[]];
      if(sql.startsWith('SELECT manager_id'))return[[{manager_id:actor.id,process_id:1},{manager_id:actor.id,process_id:2}]];
      if(options.fail && sql.startsWith('INSERT INTO workers'))throw new Error('simulated failure');
      if(sql.startsWith('INSERT INTO '))return[{insertId:nextId++}];
      return[{}];
    }
  };
  const path=require.resolve('../controllers/userControllerExtras');
  delete require.cache[path];
  const prev=Module._load;
  Module._load=function(name,...rest){
    if(name==='../config/db')return{promise(){return{getConnection:async()=>connection}}};
    if(name==='../utils/workerProfileCache')return{clearWorkerProfile(){}};
    if(name==='../utils/authUserCache')return{deleteCachedAuthUser(){}};
    if(name==='../services/refreshSessionService')return{revokeAllUserFamilies(){}};
    return prev.call(this,name,...rest);
  };
  let handler;
  try {handler=require(path).importUsersExcel;}finally{Module._load=prev;}
  const sh=sheet(rows),bytes=await sh.workbook.xlsx.writeBuffer();
  const res={statusCode:200,status(n){this.statusCode=n;return this},json(body){this.body=body;return this}};
  await handler({user:actor,body:{file_base64:Buffer.from(bytes).toString('base64')}},res);
  return {res,events};
}
test('controller performs no writes for unchanged file; commits and releases',async()=>{
  const {res,events}=await runController([row()],{users:[current()],assignments:[{worker_id:'1',process_id:1}]});
  assert.equal(res.statusCode,200);assert.equal(res.body.unchanged,1);
  assert.equal(events.filter(e=>e.sql&&/^(INSERT|UPDATE|DELETE)/.test(e.sql)).length,0);
  assert.ok(events.includes('commit'));assert.equal(events.at(-1),'release');
});
test('controller creates one worker with generated bcrypt credential and explicit process values',async()=>{
  const r=row('','w002','002','Mài','active',70);
  const {res,events}=await runController([r,r]);
  assert.equal(res.statusCode,200);assert.equal(res.body.created,1);assert.equal(res.body.duplicates,1);
  const insert=events.find(e=>e.sql?.startsWith('INSERT INTO users'));
  assert.match(insert.params[1],/^\$2[aby]\$10\$/);
  assert.ok(events.some(e=>e.sql?.startsWith('INSERT INTO worker_processes')&&e.params.length===2));
  assert.ok(events.includes('commit'));
});
test('controller rolls back on write error, never commits partial import',async()=>{
  const {res,events}=await runController([row('','w002','002')],{fail:true});
  assert.equal(res.statusCode,500);assert.ok(events.includes('rollback'));assert.ok(!events.includes('commit'));assert.equal(events.at(-1),'release');
});
