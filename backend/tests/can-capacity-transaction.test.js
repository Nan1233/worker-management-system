'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {canCapacityScopes,checkCanCapacity}=require('../domain/canCapacityTransaction');
const scope={workerId:1,workDate:'2026-12-13',shift:'A',machineLines:[{machine_id:10,machine_code:'C10',participation_start_at:'2026-12-13 23:00:00',participation_end_at:'2026-12-14 01:00:00'}]};
test('CAN keys serialize worker and physical machine across shifts and dates',()=>{
 const keys=canCapacityScopes(scope);
 assert.deepEqual(keys,canCapacityScopes({...scope,workDate:'2026-12-14',shift:'B'}));
 assert.ok(keys.includes('can-capacity:worker:1'));
 assert.ok(keys.includes('can-capacity:machine-id:10'));
 assert.throws(()=>canCapacityScopes({...scope,machineLines:[]}),{code:'CAN_CAPACITY_SCOPE_INVALID'});
});
test('CAN capacity reads pending and approved rows, ignores unrelated old legacy dates',async()=>{
 const queries=[];
 const query=async(sql,params)=>{queries.push({sql,params});return sql.includes('production_reports_temp')?[{worker_id:1,machine_code:'C9',work_date:'2026-11-01'}]:[{worker_id:2,machine_code:'C10',work_date:'2026-12-14',participation_start_at:'2026-12-14 00:00:00',participation_end_at:'2026-12-14 02:00:00'}];};
 assert.equal((await checkCanCapacity({...scope,query,excludeTempReportId:3})).valid,false);
 assert.equal(queries.length,2);assert.ok(queries.every(x=>x.sql.includes('FOR UPDATE')));assert.ok(queries[0].params.includes(3));
});
