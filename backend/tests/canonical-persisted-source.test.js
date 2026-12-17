'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildCanonicalSourceSnapshot,__test:{loadCanonicalPersistedRows}}=require('../services/monthlyExcelService');
const {reconcileProductionSnapshot}=require('../services/productionReconciliationService');

test('canonical persisted readers use independent approved month scope and preserve drift',async()=>{
 const calls=[];
 const rows=[
  [{id:11,total_time:null,deduction_time:0,actual_output:9}],
  [{id:21,report_id:11,machine_code:'5',product_code:'PX',machine_time_hours:null}],
  [{report_id:11,defect_type_id:77,quantity:0}],
  [{report_id:11,deduction_type_id:56,hours:null}],
  [{id:701,physical_ng_quantity:0}]
 ];
 const observed=await loadCanonicalPersistedRows('2026-12',async(sql,params)=>{
  const i=calls.length;calls.push(sql);
  assert.deepEqual(params,['2026-12-01','2027-01-01']);
  assert.match(sql,/pr\.status/);assert.match(sql,/split_from_report_id/);
  return rows[i];
 });
 assert.equal(calls.length,5);
 assert.match(calls[4],/EXISTS/);
 const raw={reports:[{id:10,total_time:0,deduction_time:0}],machineLines:[],deductions:[],defects:[],machineEvents:[],physicalEventDefects:[],machineLineDefects:[],...observed};
 const snapshot=buildCanonicalSourceSnapshot(raw);
 assert.equal(snapshot.approvedReports[0].report_id,11);
 assert.equal(snapshot.approvedReports[0].worker_hours,null);
 assert.equal(snapshot.approvedReports[0].worker_deduction_hours,0);
 assert.equal(snapshot.approvedMachineLines[0].machine_line_id,21);
 assert.equal(snapshot.persistedDefects[0].quantity,0);
 assert.equal(snapshot.persistedDeductions[0].hours,null);
 assert.equal(snapshot.linkedMachineEvents[0].event_id,701);
 assert.equal(snapshot.reports[0].report_id,10);
 assert.equal(Object.hasOwn(snapshot,'accountingSnapshots'),false);
 const {expectedReportDetails,expectedMachineLineDetails,expectedPhysicalEventDefects,...partial}=snapshot;
 const findings=reconcileProductionSnapshot({...partial,mode:'partial'}).findings;
 assert.ok(findings.some(f=>f.dataset==='reports'&&f.type==='MISSING'));
 assert.ok(findings.some(f=>f.dataset==='reports'&&f.type==='UNEXPECTED'));
 await assert.rejects(loadCanonicalPersistedRows('2026-12',async()=>null),{code:'RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED'});
});
