const test=require('node:test'),assert=require('node:assert/strict');
const {summarizeSaved}=require('../../shared/xlbvSavedSummary.cjs');
const make=(classification='DIRECT',cap=12)=>({actual_time:5,standard_output:100,training_percent_snapshot:50,actual_output:190,tt_ok:185,tt_ng:5,extra_data:{xlbv_mapping_v1:{version:'xlbv-v1',classification,workerHours:5,eligibleHours:classification==='DIRECT'?4:0,trainingFactor:.5,hourlyRate:100,output:190,ok:185,ng:5,description:'work',maxReportHours:cap}}});
test('saved snapshots preserve separate classifications and historical cap',()=>{const rows=[make(),make('OUTSIDE',6),make('INDIRECT',8)];const s=summarizeSaved(rows);assert.deepEqual(s.hours,{DIRECT:5,INDIRECT:5,OUTSIDE:5});assert.equal(s.directCount,1);assert.equal(s.G4,.95);assert.equal(s.H4,20);assert.equal(s.quantities.OUTSIDE.output,190);});
test('legacy and inconsistent snapshots never supply inferred mapping',()=>{const s=summarizeSaved([make(),{...make(),extra_data:{}},{...make(),actual_time:4}]);assert.equal(s.unresolvedCount,2);assert.equal(s.G4,null);assert.equal(s.H4,null);});

test('monthly API uses approved direct H4 and keeps operational output separate',()=>{
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const base={worker_id:1,process_id:6,status:'approved',work_date:'2026-12-01'};
 const direct={...base,...make(),id:1}, outside={...base,...make('OUTSIDE'),id:2};
 const [m]=buildCommonProcessMonthlySummaries([direct,outside,direct,{...direct,id:3,status:'pending'}]);
 assert.deepEqual([m.actual_output,m.planned_output,m.percent,m.score],[380,200,95,20]);
 const [legacy]=buildCommonProcessMonthlySummaries([direct,{...outside,extra_data:{}}]);
 assert.deepEqual([legacy.actual_output,legacy.planned_output,legacy.percent,legacy.score],[380,null,null,null]);
});
