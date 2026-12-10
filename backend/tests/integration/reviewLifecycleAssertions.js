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
  const race=await Promise.all(['Concurrent A','Concurrent B'].map(note=>h.request('PUT','/api/production-temp/'+id,{token:workerToken,body:{...body,note,expected_updated_at:version}})));
  assert.deepEqual(race.map(result=>result.status).sort((a,b)=>a-b),[200,409],code+' concurrent pending writes');
  assert.equal((await detail()).note,race[0].status===200?'Concurrent A':'Concurrent B');
  const rejected=await h.request('POST','/api/production-temp/reject-selected',{token:managerToken,body:{ids:[id],reason:'Synthetic review correction'}});
  assert.equal(rejected.status,200,JSON.stringify(rejected.body));
  const rejectedRow=await detail();
  assert.equal(rejectedRow.status,'rejected');
  const resubmitted=await h.request('PUT','/api/production-temp/'+id,{token:workerToken,body:{...body,note:'Synthetic resubmission',expected_updated_at:rejectedRow.updated_at}});
  assert.equal(resubmitted.status,200,JSON.stringify(resubmitted.body));
  const returned=await detail();
  assert.equal(Number(returned.id),Number(id));
  assert.equal(returned.status,'pending');
  assert.equal(returned.review_note??null,null);
  assert.equal(String(returned.work_date).slice(0,10),body.work_date);
  const approval=await h.request('POST','/api/production-temp/approve-selected',{token:managerToken,body:{ids:[id]}});
  assert.equal(approval.status,200,JSON.stringify(approval.body));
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
  const [[count]]=await db.query('SELECT COUNT(*) AS n FROM production_reports WHERE source_temp_id=?',[id]);
  assert.equal(Number(count.n),1);
}
module.exports={verifyReviewLifecycle};
