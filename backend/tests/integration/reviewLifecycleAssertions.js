'use strict';
const assert = require('node:assert/strict');
const h = require('./harness');

// Exercise actual review transitions with version checks. Do not assume a
// process-specific scoring formula or mutate the authoritative machine output.
async function verifyReviewLifecycle({db, workerToken, managerToken, body, code, machine=false}) {
  const created = await h.submitReport(workerToken, body);
  assert.equal(created.status,201,JSON.stringify(created.body));
  const id=created.body.id;
  const detail=async()=>{
    const res=await h.request('GET','/api/production-temp/'+id,{token:workerToken});
    assert.equal(res.status,200,JSON.stringify(res.body));
    return res.body.data;
  };
  const initial=await detail();
  assert.equal(initial.status,'pending');
  assert.ok(initial.updated_at);
  const patch={...body,note:'Synthetic pending correction',expected_updated_at:initial.updated_at};
  const pending=await h.request('PUT','/api/production-temp/'+id,{token:workerToken,body:patch});
  assert.equal(pending.status,200,JSON.stringify(pending.body));
  const edited=await detail();
  assert.equal(Number(edited.id),Number(id));
  assert.equal(edited.status,'pending');
  assert.equal(edited.note,'Synthetic pending correction');
  const stale=await h.request('PUT','/api/production-temp/'+id,{token:workerToken,body:{...patch,note:'Stale write',expected_updated_at:'2000-01-01 00:00:00'}});
  assert.equal(stale.status,409,JSON.stringify(stale.body));
  assert.equal((await detail()).note,'Synthetic pending correction');
  const version=(await detail()).updated_at;
  const auditCount=async()=>Number((await db.query("SELECT COUNT(*) AS n FROM report_edit_logs WHERE report_type='temp' AND report_id=?",[id]))[0][0].n);
  const beforeRaceAudit=await auditCount();
  const race=await Promise.all(['Concurrent A','Concurrent B'].map(note=>h.request('PUT','/api/production-temp/'+id,{token:workerToken,body:{...body,note,expected_updated_at:version}})));
  assert.deepEqual(race.map(result=>result.status).sort((a,b)=>a-b),[200,409],code+' concurrent pending writes');
  const winner=await detail();
  assert.equal(winner.note,race[0].status===200?'Concurrent A':'Concurrent B');
  assert.ok(new Date(winner.updated_at).getTime()>new Date(version).getTime());
  assert.equal(await auditCount(),beforeRaceAudit+1,'only winning edit may write audit');
  const list=async()=>{
    const result=await h.request('GET','/api/production-temp/pending?date_from='+body.work_date+'&date_to='+body.work_date+'&process_id='+body.process_id+'&page=1&page_size=20&include_meta=1',{token:managerToken});
    assert.equal(result.status,200,JSON.stringify(result.body));
    return result.body.data.map(row=>Number(row.id));
  };
  assert.ok((await list()).includes(Number(id)),'warm pending cache before reject');
  const rejected=await h.request('POST','/api/production-temp/reject-selected',{token:managerToken,body:{ids:[id],reason:'Synthetic review correction'}});
  assert.equal(rejected.status,200,JSON.stringify(rejected.body));
  const rejectedRow=await detail();
  assert.equal(rejectedRow.status,'rejected');
  assert.ok(!(await list()).includes(Number(id)),'warm empty cache after reject');
  const resubmitted=await h.request('PUT','/api/production-temp/'+id,{token:workerToken,body:{...body,note:'Synthetic resubmission',expected_updated_at:rejectedRow.updated_at}});
  assert.equal(resubmitted.status,200,JSON.stringify(resubmitted.body));
  const returned=await detail();
  assert.equal(Number(returned.id),Number(id));
  assert.equal(returned.status,'pending');
  assert.equal(returned.review_note??null,null);
  assert.ok((await list()).includes(Number(id)),'resubmitted report must reappear immediately, without TTL wait');
  assert.equal(String(returned.work_date).slice(0,10),body.work_date);
  const approval=await h.request('POST','/api/production-temp/approve-selected',{token:managerToken,body:{ids:[id]}});
  assert.equal(approval.status,200,JSON.stringify(approval.body));
  assert.ok(!(await list()).includes(Number(id)),'approved report must leave pending cache');
  const approvedId=approval.body.data.approved_ids[0];
  const [[before]]=await db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]);
  assert.ok(before);
  const update={...(machine?{}:{...body,tt_ok:Number(before.tt_ok)+1,actual_output:Number(before.actual_output)+1}),note:'Synthetic approved correction',reason:'Synthetic approved review',expected_updated_at:before.updated_at};
  const changed=await h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:update});
  assert.equal(changed.status,200,JSON.stringify(changed.body));
  const [[after]]=await db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]);
  assert.equal(after.note,'Synthetic approved correction');
  assert.equal(Number(after.source_temp_id),Number(id));
  for(const key of ['process_id','total_time','actual_time','deduction_time','tt_ng','standard_output','training_percent_snapshot'])assert.equal(String(after[key]),String(before[key]),code+' approved edit preserves '+key);
  assert.equal(Number(after.tt_ok),Number(before.tt_ok)+(machine?0:1));
  assert.equal(Number(after.actual_output),Number(before.actual_output)+(machine?0:1));
  const staleApproved=await h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:{...update,note:'Stale approved write',expected_updated_at:'2000-01-01 00:00:00'}});
  assert.equal(staleApproved.status,409,JSON.stringify(staleApproved.body));
  const approvedAudit=async()=>Number((await db.query("SELECT COUNT(*) AS n FROM activity_logs WHERE action='REPORT_UPDATED' AND entity_type='approved_report' AND entity_id=?",[String(approvedId)]))[0][0].n);
  const auditBefore=await approvedAudit();
  const raceVersion=after.updated_at;
  const approvedRace=await Promise.all(['Approved concurrent A','Approved concurrent B'].map(note=>h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:{note,reason:'Synthetic concurrent approved edit',expected_updated_at:raceVersion}})));
  assert.deepEqual(approvedRace.map(result=>result.status).sort((a,b)=>a-b),[200,409],code+' concurrent approved writes');
  const [[winnerRow]]=await db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]);
  assert.equal(winnerRow.note,approvedRace[0].status===200?'Approved concurrent A':'Approved concurrent B');
  assert.ok(new Date(winnerRow.updated_at).getTime()>new Date(raceVersion).getTime());
  assert.equal(await approvedAudit(),auditBefore+1);
  for(const key of ['tt_ok','tt_ng','actual_output','total_time','actual_time','deduction_time','training_percent_snapshot','standard_output'])assert.equal(String(winnerRow[key]),String(after[key]),code+' race preserves '+key);
  // Restore the known post-edit snapshot, not an assumed initial version number.
  const targetVersion=Number(changed.body.version);
  assert.ok(Number.isSafeInteger(targetVersion)&&targetVersion>0);
  const restore=(version,expected_updated_at)=>h.request('POST','/api/production/'+approvedId+'/versions/'+version+'/restore',{token:managerToken,body:{expected_updated_at,reason:'Synthetic restore race'}});
  const readApproved=async()=>(await db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]))[0][0];
  const restoreAudit=async()=>Number((await db.query("SELECT COUNT(*) AS n FROM activity_logs WHERE action='REPORT_RESTORED' AND entity_type='approved_report' AND entity_id=?",[String(approvedId)]))[0][0].n);
  const versionCount=async()=>Number((await db.query("SELECT COUNT(*) AS n FROM report_versions WHERE report_type='approved' AND report_id=?",[approvedId]))[0][0].n);
  const preRestoreAudit=await restoreAudit(),preRestoreVersions=await versionCount();
  const restoreRace=await Promise.all([restore(targetVersion,winnerRow.updated_at),restore(targetVersion,winnerRow.updated_at)]);
  assert.deepEqual(restoreRace.map(r=>r.status).sort((a,b)=>a-b),[200,409],code+' concurrent restores');
  const restored=await readApproved();
  assert.equal(restored.note,after.note);
  assert.ok(new Date(restored.updated_at).getTime()>new Date(winnerRow.updated_at).getTime());
  assert.equal(await restoreAudit(),preRestoreAudit+1);
  assert.equal(await versionCount(),preRestoreVersions+2);
  const editAuditBefore=await approvedAudit(),restoreAuditBefore=await restoreAudit();
  const mixed=await Promise.all([
    h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:{note:'Mixed race edit winner',reason:'Synthetic edit versus restore',expected_updated_at:restored.updated_at}}),
    restore(targetVersion,restored.updated_at)
  ]);
  assert.deepEqual(mixed.map(r=>r.status).sort((a,b)=>a-b),[200,409],code+' edit versus restore');
  const final=await readApproved();
  assert.equal(final.note,mixed[0].status===200?'Mixed race edit winner':after.note);
  assert.ok(new Date(final.updated_at).getTime()>new Date(restored.updated_at).getTime());
  assert.equal(await approvedAudit(),editAuditBefore+(mixed[0].status===200?1:0));
  assert.equal(await restoreAudit(),restoreAuditBefore+(mixed[1].status===200?1:0));
  for(const key of ['tt_ok','tt_ng','actual_output','total_time','actual_time','deduction_time','training_percent_snapshot','standard_output'])assert.equal(String(final[key]),String(after[key]),code+' restore parity '+key);
  const [[count]]=await db.query('SELECT COUNT(*) AS n FROM production_reports WHERE source_temp_id=?',[id]);
  assert.equal(Number(count.n),1);
}
module.exports={verifyReviewLifecycle};
