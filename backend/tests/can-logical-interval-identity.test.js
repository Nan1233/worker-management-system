'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
test('active CAN logical identity distinguishes runs and normalizes equivalent timestamps',()=>{
 const modulePath=require.resolve('../utils/logicalDuplicateReportIdentity');
 const script=`const assert=require('node:assert/strict');const {buildLogicalDuplicateKey:key}=require(${JSON.stringify(modulePath)});
 const base={workerId:1,processId:8,workDate:'2026-12-13',shift:'A',operationMode:'MACHINE'};
 const line={machine_code:'C1',product_code:'P1',participation_start_at:'2026-12-13 08:00:00',participation_end_at:'2026-12-13 11:00:00'};
 const k=(patch,processId=8)=>key({...base,processId,machineLines:[{...line,...patch}]});
 assert.equal(k({}),k({participation_start_at:'2026-12-13T08:00:00.000Z'}));
 assert.notEqual(k({}),k({participation_start_at:'2026-12-13 14:00:00',participation_end_at:'2026-12-13 16:00:00'}));
 assert.equal(k({},2),k({participation_start_at:'2026-12-13 09:00:00'},2));
 assert.notEqual(k({},60002),k({participation_start_at:'2026-12-13 09:00:00'},60002));`;
 const child=spawnSync(process.execPath,['-e',script],{encoding:'utf8',env:{...process.env,NODE_ENV:'test',KTC_TEST_CAN_PARTICIPATION:'1'}});
 assert.equal(child.status,0,child.stderr);
});
