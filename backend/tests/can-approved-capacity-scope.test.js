'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {canIdentityKeys,canCapacityScopes}=require('../domain/canCapacityTransaction');
test('historical approved scope can lock identities without inventing an interval',()=>{
 const old={workerId:1,machineLines:[{machine_id:10,machine_code:'C10'}]};
 const next={workerId:2,workDate:'2026-12-13',shift:'A',machineLines:[{machine_id:11,machine_code:'C11',participation_start_at:'2026-12-13 08:00:00',participation_end_at:'2026-12-13 09:00:00'}]};
 assert.throws(()=>canCapacityScopes(old),{code:'CAN_CAPACITY_SCOPE_INVALID'});
 assert.deepEqual([...new Set([...canIdentityKeys(old),...canCapacityScopes(next)])].sort(),['can-capacity:machine-code:C10','can-capacity:machine-code:C11','can-capacity:machine-id:10','can-capacity:machine-id:11','can-capacity:worker:1','can-capacity:worker:2']);
});
