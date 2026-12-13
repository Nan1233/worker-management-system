'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {VERSION,validate,project,summarize}=require('../../shared/xlbvMappingCandidate.cjs');
const direct={version:VERSION,classification:'DIRECT',workerHours:5,eligibleHours:4,trainingFactor:.5,hourlyRate:100,output:190};
const other=classification=>({version:VERSION,classification,workerHours:2,eligibleHours:null,trainingFactor:null,hourlyRate:null,output:null});
test('candidate explicitly separates K and L, training and classifications',()=>{
 assert.deepEqual(project(direct).cells,{I:.5,K:5,L:4,rate:100,P:190});
 assert.equal(project(direct).plannedOutput,200);
 assert.deepEqual(summarize([direct,other('INDIRECT'),other('OUTSIDE')]),{hours:{DIRECT:5,INDIRECT:2,OUTSIDE:2},E4:200,F4:190,G4:.95,H4:20});
});
test('no inference for historical rows or missing mapping; zero stays distinct',()=>{
 for(const patch of [{version:null},{classification:null},{eligibleHours:null},{eligibleHours:6},{trainingFactor:null},{trainingFactor:1.1},{output:1.5}])assert.equal(validate({...direct,...patch}),false);
 assert.equal(validate({actual_time:4,training_percent_snapshot:50}),false);
 assert.equal(validate({...other('INDIRECT'),output:0}),false);
 assert.equal(summarize([{...direct,eligibleHours:0,output:0}]).H4,null);
 assert.equal(summarize([other('OUTSIDE')]).H4,null);
});
