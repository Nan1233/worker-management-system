'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
test('product dashboard SQL protects hourly parent quantities independently',()=>{const source=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');const sql=source.split('\n').find(l=>l.includes('AS product_code,COUNT(CASE'));assert.ok(sql);for(const f of ['actual_output','tt_ok','tt_ng']){assert.ok(sql.includes('r.'+f+' IS NULL'));assert.ok(sql.includes('r.'+f+'<>FLOOR(r.'+f+')'));assert.ok(sql.includes('r.'+f+'<>ROUND(r.'+f+',2)'));}assert.ok(sql.includes('COUNT(CASE WHEN NOT (r.process_id IN (8,60002))'));assert.ok(source.includes('quantity:nullableNumber(r.quantity)'));});


test('manual XLBV/SX3 product dashboard uses approved parent quantities and leaves unconfirmed plan unavailable', (t)=>{
 let DatabaseSync;try{({DatabaseSync}=require('node:sqlite'));}catch{t.skip('Node SQLite unavailable');return;}
 const source=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
 const line=source.split('\n').find(l=>l.includes('AS product_code,COUNT(CASE'));
 const query=line.slice(line.indexOf('SELECT TRIM'),line.indexOf('`,[from,to')).replace('${scope.clause}','');
 const db=new DatabaseSync(':memory:');
 try{
  db.function('FLOOR',Math.floor);
  // SQLite JSON_EXTRACT already returns unquoted scalar values; preserve MySQL string comparison semantics.
  db.function('JSON_UNQUOTE', value=>value==null?null:String(value));
  db.exec("CREATE TABLE processes(id INTEGER,process_code TEXT); INSERT INTO processes VALUES(91,'XLBV'),(92,'SX3'); CREATE TABLE production_reports(id INTEGER,process_id INTEGER,product_name TEXT,actual_output REAL,tt_ok REAL,tt_ng REAL,standard_output REAL,actual_time REAL,status TEXT,work_date TEXT,extra_data TEXT); CREATE TABLE production_report_machine_lines(report_id INTEGER,product_code TEXT,counted_output REAL,maximum_output REAL,ok_quantity REAL,ng_quantity REAL);");
  const insert=db.prepare("INSERT INTO production_reports VALUES(?,?,?,?,?,?,100,2,?,'2026-12-01','{}')");
  insert.run(1,91,'X',12,10,2,'approved');insert.run(2,91,'X',8,7,1,'approved');insert.run(3,92,'S',0,0,0,'approved');insert.run(4,91,'X',999,999,0,'pending');insert.run(5,91,'X',999,999,0,'deleted');
  insert.run(7,91,'X',999,999,0,'approved');
  db.exec(`UPDATE production_reports SET extra_data='{"split_from_report_id":7}' WHERE id=2`);
  db.exec("INSERT INTO production_report_machine_lines VALUES(1,'X',999,999,999,0),(1,'X',999,999,999,0)");
  const run=()=>db.prepare(query).all('2026-12-01','2026-12-31',201,0);
  assert.ok(query.includes('GROUP BY 1'), 'group by exact selected product expression under ONLY_FULL_GROUP_BY');
  const rows=run(),x=rows.find(r=>r.product_code==='X'),s=rows.find(r=>r.product_code==='S');
  assert.deepEqual([x.quantity,x.ok,x.ng,x.report_count,x.unknown_worker_plan_count],[20,17,3,2,2]);
  assert.deepEqual([s.quantity,s.ok,s.ng,s.report_count,s.unknown_worker_plan_count],[0,0,0,1,1]);
  const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
  const monthly=buildCommonProcessMonthlySummaries([{id:1,worker_id:1,process_code:'XLBV',status:'approved',work_date:'2026-12-01',actual_output:12,tt_ok:10,tt_ng:2,standard_output:100,actual_time:2,training_percent_snapshot:100},{id:2,worker_id:1,process_code:'XLBV',status:'approved',work_date:'2026-12-01',actual_output:8,tt_ok:7,tt_ng:1,standard_output:100,actual_time:2,training_percent_snapshot:100}])[0];
  assert.deepEqual([x.quantity,x.ok,x.ng],[monthly.actual_output,monthly.tt_ok,monthly.tt_ng]);assert.equal(monthly.score,null);
  insert.run(6,91,'X',1.5,1.5,null,'approved');const invalid=run().find(r=>r.product_code==='X');assert.deepEqual([invalid.quantity,invalid.ok,invalid.ng,invalid.report_count],[null,null,null,3]);
  for(let i=0;i<205;i++)insert.run(100+i,91,'P'+String(i).padStart(3,'0'),i,i,0,'approved');
  const first=db.prepare(query).all('2026-12-01','2026-12-31',201,0);
  const second=db.prepare(query).all('2026-12-01','2026-12-31',201,200);
  const combined=[...first.slice(0,200),...second];
  assert.equal(first.length,201);assert.equal(combined.length,207);assert.equal(new Set(combined.map(r=>r.product_code)).size,207);
  assert.ok(combined.some(r=>r.product_code==='P000'&&r.quantity===0));assert.ok(combined.some(r=>r.product_code==='X'&&r.quantity===null));
  assert.equal(db.prepare(query).all('2026-12-01','2026-12-31',8,0).length,8);
 }finally{db.close();}
});
