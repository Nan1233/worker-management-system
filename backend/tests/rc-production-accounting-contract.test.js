'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {addGiaCongPhysicalMachineHours}=require('../services/giaCongPhysicalMachineHours');
const {getProcessMachinePolicy,PROCESS_IDS}=require('../domain/processMachinePolicy');
const {calculateProductionOutput}=require('../../shared/productionOutput.cjs');
test('GC physical event counted once despite two worker participation lines',()=>{
 const events=new Map([[17,{machine_time_hours:8}],[99,{machine_time_hours:2}]]),seenEvents=new Set();
 let grossHours=0;
 for(const line of [{machine_event_id:17,machine_time_hours:5},{machine_event_id:17,machine_time_hours:3},{machine_event_id:99,machine_time_hours:9}]){
  ({grossHours}=addGiaCongPhysicalMachineHours({line,events,seenEvents,grossHours}));
 }
 assert.equal(grossHours,10);
 assert.deepEqual([...seenEvents],[17,99]);
});
test('missing linked physical event makes gross hours unknown, not worker hours or zero',()=>{
 const events=new Map([[17,{machine_time_hours:8}]]),seenEvents=new Set();
 let grossHours=0;
 for(const line of [{machine_event_id:17,machine_time_hours:5},{machine_event_id:99,machine_time_hours:9},{machine_time_hours:2}]){
  ({grossHours}=addGiaCongPhysicalMachineHours({line,events,seenEvents,grossHours}));
 }
 assert.equal(grossHours,null);
 assert.deepEqual([...seenEvents],[17]);
});
test('XLBV and SX3 remain manual-only; K1 K2 retain existing single-machine policy',()=>{
 for(const code of ['XLBV','SX3']) assert.deepEqual(getProcessMachinePolicy(PROCESS_IDS[code]),{code,mode:'MANUAL_ONLY',minMachines:0,maxMachines:0});
 for(const code of ['K1','K2']) assert.equal(getProcessMachinePolicy(PROCESS_IDS[code]).maxMachines,1);
});
test('shared current output contract preserves fractional quantity and counts every NG including KQD',()=>{
 assert.deepEqual(calculateProductionOutput({ok:12.5,defects:[{quantity:.25},{quantity:.5,defect_code:'KQD'}]}),{ttOk:12.5,totalNg:.75,countedNg:.75,actualOutput:13.25});
 assert.deepEqual(calculateProductionOutput({ok:100,defects:[{quantity:2},{quantity:3,defect_code:'KQD'}]}),{ttOk:100,totalNg:5,countedNg:5,actualOutput:105});
});
