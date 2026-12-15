'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
test('worker dashboard executes aggregate expressions with independent plan availability', (t)=>{
 let DatabaseSync;try{({DatabaseSync}=require('node:sqlite'));}catch{t.skip('Node SQLite unavailable');return;}
 const source=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
 const sql=source.split('\n').find(l=>l.includes('AS common_hourly_count'));
 const select=sql.slice(sql.indexOf('CASE WHEN COUNT(*)=0'),sql.indexOf(',COUNT(CASE WHEN (p.process_code IN',sql.indexOf('AS unknown_worker_plan_count')));
 const db=new DatabaseSync(':memory:');
 try{
 db.function('FLOOR',Math.floor);
 db.exec('CREATE TABLE reports(process_id INTEGER,actual_output REAL,standard_output REAL,actual_time REAL);CREATE TABLE processes(id INTEGER,process_code TEXT);INSERT INTO processes VALUES (7,\'EP\')');
 const run=(rows)=>{db.exec('DELETE FROM reports');const insert=db.prepare('INSERT INTO reports VALUES (?,?,?,?)');for(const row of rows)insert.run(...row);const result=db.prepare('SELECT '+select+', SUM(r.standard_output*r.actual_time) AS plan FROM reports r CROSS JOIN processes p').get();return [result.actual_output,result.unknown_worker_plan_count,result.plan];};
 assert.deepEqual(run([[7,null,100,8]]),[null,0,800]);
 assert.deepEqual(run([[60003,0,100,8]]),[0,0,800]);
 assert.deepEqual(run([[7,1.5,100,8]]),[null,0,800]);
 assert.deepEqual(run([[7,5,null,8]]),[5,1,null]);
 assert.deepEqual(run([[7,5,100,8],[8,1.25,10,2]]),[null,1,820]);
 db.exec("UPDATE processes SET id=91,process_code='XLBV'");
 assert.deepEqual(run([[91,1.25,100,2]]),[null,1,200]);
 assert.deepEqual(run([[91,0,100,2]]),[0,1,200]);
 db.exec("UPDATE processes SET id=92,process_code='SX3'");
 assert.deepEqual(run([[92,null,100,2]]),[null,0,200]);
 assert.deepEqual(run([[92,5,100,2]]),[5,0,200]);
 }finally{db.close();}
});
