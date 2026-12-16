'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {validateRestoreEventLinks}=require('../models/approvedReportSnapshotDataModel');
test('GC restore locks both workers before machine scopes and parent row',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../services/approvedReportRestoreService.js'),'utf8');
 const start=s.indexOf('if (Number(observed.process_id) === 1)');
 const worker=s.indexOf('SELECT id FROM workers WHERE id IN',start);
 const machine=s.indexOf('await model.lockMachineCapacityKeys',worker);
 const parent=s.indexOf('SELECT * FROM production_reports WHERE id=? FOR UPDATE',machine);
 assert.ok(start>=0&&worker>start&&machine>worker&&parent>machine);
 assert.match(s.slice(start,parent),/Number\(target.report.worker_id\)/);
 assert.match(s.slice(start,parent),/\.sort\(\(a,b\)=>a-b\)/);
});
test('GC restore locks explicit approved events in ID order without requiring clocks',async()=>{
 const calls=[],report={process_id:1,work_date:'2026-12-13',shift:'A'};
 const line={machine_id:10,machine_code:'M10',product_code:'P1'};
 const snapshot={report,machineLines:[{line:{...line,machine_event_id:43}},{line:{...line,machine_event_id:42}}]};
 const executor={query:async(sql,[id])=>{calls.push(id);assert.match(sql,/FOR UPDATE/);return [[{...report,...line,id,status:'approved'}]]}};
 assert.equal(await validateRestoreEventLinks({snapshot,executor,normalizeDateValue:v=>v,httpError:(status,code,message)=>Object.assign(Error(message),{status,code})}),true);
 assert.deepEqual(calls,[42,43]);
});
