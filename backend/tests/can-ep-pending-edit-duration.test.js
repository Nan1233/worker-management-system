'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {canCapacityScopes,checkCanCapacity}=require('../domain/canCapacityTransaction');
const source=fs.readFileSync(path.join(__dirname,'../models/productionTempUpdateModel.js'),'utf8');
const start=source.indexOf('const pendingDay='),end=source.indexOf('async function lockAndCheckCanPendingScope',start);
const {pendingDurationScope,preservePendingCanClocks}=vm.runInNewContext(source.slice(start,end)+'\n({pendingDurationScope,preservePendingCanClocks})');
const current={process_id:8,worker_id:1,work_date:'2026-12-13',shift:'A',total_time:4,actual_time:3,deduction_time:1};
const line={machine_id:10,machine_code:'C10',product_code:'P1',machine_time_hours:5,actual_time_hours:4,deduction_time_hours:1};
test('CAN/EP pending edit accepts omitted clocks, checks changed durations and excludes own report',async()=>{
 for(const process_id of [8,7]){
  const scope=pendingDurationScope({...current,process_id},{total_time:6,actual_time:5},[line],9);
  const own={...current,...line,source:'temp',report_id:9,worker_id:1};
  const other={...current,...line,source:'approved',report_id:9,worker_id:2,machine_time_hours:7,actual_time_hours:6};
  const query=async sql=>sql.includes('production_reports_temp')?[own]:[other];
  const result=await checkCanCapacity({...scope,query});
  assert.equal(result.valid,true);assert.equal(result.machineHours,12);assert.equal(result.workerHours,6);
  const excess=pendingDurationScope({...current,process_id},{total_time:6,actual_time:5},[{...line,machine_time_hours:6,actual_time_hours:5}],9);
  assert.equal((await checkCanCapacity({...excess,query})).reason,'DURATION_LIMIT_EXCEEDED');
 }
});
test('old and new machine/date/shift scopes are distinct and both are locked',()=>{
 const oldScope=pendingDurationScope(current,{},[line],9);
 const next=pendingDurationScope(current,{work_date:'2026-12-14',shift:'B'},[{...line,machine_id:11,machine_code:'C11'}],9);
 assert.ok(canCapacityScopes(oldScope).includes('can-capacity:machine-id:10:2026-12-13:A'));
 assert.ok(canCapacityScopes(next).includes('can-capacity:machine-id:11:2026-12-14:B'));
 assert.match(source,/lockCanParticipationKeys\(\[oldScope,nextScope\],connection\)/);
 assert.match(source,/canCapacityScopes\(scope\)\.some\(key => !canPendingAdmission.keys.has\(key\)\)/);
});
test('historical timestamps survive omitted payload only for the same run',()=>{
 const old={...line,participation_start_at:'2026-12-13 08:00:00.123',participation_end_at:'2026-12-13 13:00:00.456'};
 const before=JSON.stringify(old);
 const result=preservePendingCanClocks(current,{},[old],[{...line,participation_start_at:null,participation_end_at:null}])[0];
 assert.equal(result.participation_start_at,old.participation_start_at);assert.equal(result.participation_end_at,old.participation_end_at);
 for(const [patch,next] of [[{shift:'B'},line],[{work_date:'2026-12-14'},line],[{worker_id:2},line],[{}, {...line,machine_id:11,machine_code:'C11'}],[{}, {...line,product_code:'P2'}]]){
  const changed=preservePendingCanClocks(current,patch,[old],[next])[0];
  assert.equal(changed.participation_start_at,null);assert.equal(changed.participation_end_at,null);
 }
 assert.equal(JSON.stringify(old),before);
});
test('pending duration admission occurs before writes with the caller transaction connection',()=>{
 const lock=source.indexOf('await createModel.lockCanParticipationKeys([oldScope,nextScope],connection)');
 const check=source.indexOf('await lockAndCheckCanPendingScope(connection,scope)',lock);
 const write=source.indexOf('UPDATE production_reports_temp SET',check);
 assert.ok(lock>=0&&check>lock&&write>check);
 assert.match(source,/query:\(sql,params\)=>query\(connection,sql,params\)/);
 assert.match(source,/ownsTransaction \? await rollback\(connection\)/);
});
