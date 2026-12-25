'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {savedMapping,summarizeSaved}=require('../../shared/xlbvSavedSummary.cjs');
const mapping={version:'xlbv-v1',classification:'DIRECT',workerHours:2,eligibleHours:2,trainingFactor:0.333,hourlyRate:100,output:60,ok:59,ng:1,maxReportHours:12};
const report={actual_time:'2.0000',standard_output:'100.000000',training_percent_snapshot:'33.30',actual_output:60,tt_ok:59,tt_ng:1,extra_data:JSON.stringify({xlbv_mapping_v1:mapping})};
test('XLBV saved training snapshot tolerates binary representation only',()=>{
 assert.deepEqual(savedMapping(report),mapping);
 const summary=summarizeSaved([report]);
 assert.equal(summary.unresolvedCount,0);
 assert.equal(summary.directCount,1);
 assert.ok(summary.E4>0);
});
test('XLBV saved mapping rejects changed training snapshot and missing snapshot',()=>{
 assert.equal(savedMapping({...report,training_percent_snapshot:'33.31'}),null);
 assert.equal(savedMapping({...report,training_percent_snapshot:null}),null);
 assert.equal(savedMapping({...report,training_percent_snapshot:'not-a-number'}),null);
 assert.equal(summarizeSaved([{...report,training_percent_snapshot:'33.31'}]).E4,null);
});
