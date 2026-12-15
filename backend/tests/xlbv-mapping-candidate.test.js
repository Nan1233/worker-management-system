'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {VERSION,validate,project,summarize}=require('../../shared/xlbvMappingCandidate.cjs');
const direct={version:VERSION,classification:'DIRECT',workerHours:5,eligibleHours:4,trainingFactor:.5,hourlyRate:100,output:190,ok:185,ng:5};
const other=classification=>({version:VERSION,classification,workerHours:2,eligibleHours:0,trainingFactor:1,hourlyRate:null,output:100,ok:98,ng:2,description:'Synthetic activity'});
test('Owner v1 separates K/L and preserves non-direct output and quality without scoring it',()=>{
 assert.deepEqual(project(direct).cells,{I:.5,K:5,L:4,rate:100,P:190});
 assert.equal(project(direct).plannedOutput,200);
 const m=summarize([direct,other('INDIRECT'),other('OUTSIDE')]);
 assert.deepEqual(m.hours,{DIRECT:5,INDIRECT:2,OUTSIDE:2});
 assert.deepEqual(m.quantities.OUTSIDE,{output:100,ok:98,ng:2});
 assert.deepEqual(m.quantities.INDIRECT,{output:100,ok:98,ng:2});
 assert.deepEqual([m.E4,m.F4,m.G4,m.H4],[200,190,.95,20]);
});
test('legacy, invalid, zero, missing quantities and configurable report limit',()=>{
 for(const patch of [{version:'xlbv-hypothesis-v1'},{classification:null},{eligibleHours:null},{eligibleHours:6},{trainingFactor:null},{trainingFactor:1.1},{output:1.5},{ok:184}])assert.equal(validate({...direct,...patch}),false);
 assert.equal(validate({actual_time:4,training_percent_snapshot:50}),false);
 assert.equal(validate({...direct,workerHours:13}),false);
 assert.equal(validate({...direct,workerHours:13},{maxReportHours:14}),true);
 assert.equal(validate(direct,{maxReportHours:4}),false);
 assert.equal(summarize([{...direct,eligibleHours:0,output:0,ok:0,ng:0}]).H4,null);
 assert.equal(summarize([other('OUTSIDE')]).H4,null);
 const missing={...other('INDIRECT'),output:null,ok:null,ng:null};
 assert.equal(summarize([direct,missing]).quantities.INDIRECT.output,null);
 assert.equal(summarize([direct,missing]).H4,20);
});
