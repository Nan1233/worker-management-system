'use strict';
const assert = require('node:assert/strict');
const h = require('./harness');

// Exercise actual review transitions with version checks. Do not assume a
// process-specific scoring formula or mutate the authoritative machine output.
async function verifyReviewLifecycle({db, workerToken, managerToken, body, code, machine=false, historicalVersionId=null,peerToken=null,outsiderToken=null}) {
  const created = await h.submitReport(workerToken, body);
  assert.equal(created.status,201,JSON.stringify(created.body));
  const id=created.body.id;
  const assertHistorical=(row,stage)=>{
    if(historicalVersionId===null)return;
    assert.equal(Number(row.standard_version_id),historicalVersionId,code+' '+stage+' historical version');
    assert.equal(Number(row.standard_output),Number(body.standard_output),code+' '+stage+' historical rate');
  };
  const assertLines=(lines,stage)=>{
    assert.equal(lines.length,body.machine_lines.length,code+' '+stage+' line count');
    for(const line of lines)assertHistorical(line,stage+' machine line');
  };
  const assertApprovedHistorical=async(row,stage)=>{
    if(historicalVersionId===null)return;
    if(!machine)return assertHistorical(row,stage);
    const [lines]=await db.query('SELECT standard_version_id,standard_output FROM production_report_machine_lines WHERE report_id=? ORDER BY sort_order,id',[row.id]);
    assertLines(lines,stage);
  };
  const assertPendingHistorical=async(stage)=>{
    if(historicalVersionId===null)return;
    if(machine){
      const [lines]=await db.query('SELECT standard_version_id,standard_output FROM production_temp_machine_lines WHERE temp_report_id=? ORDER BY sort_order,id',[id]);
      return assertLines(lines,stage);
    }
    const [[row]]=await db.query('SELECT standard_version_id,standard_output FROM production_reports_temp WHERE id=?',[id]);
    assert.ok(row);
    assertHistorical(row,stage);
  };
  const checkManualChildren=async(pending,reportId)=>{
    if(code!=='XLBV')return null;
    const prefix=pending?'production_temp':'production_report',fk=pending?'temp_report_id':'report_id';
    const read=async suffix=>(await db.query('SELECT * FROM ?? WHERE ??=? ORDER BY id',[prefix+'_'+suffix,fk,reportId]))[0];
    const defects=await read('defects'),deductions=await read('deductions'),lines=await read('machine_lines');
    assert.deepEqual(defects.map(r=>[Number(r.defect_type_id),Number(r.quantity)]),body.defects.map(r=>[Number(r.defect_type_id),Number(r.quantity)]));
    assert.deepEqual(deductions.map(r=>[Number(r.deduction_type_id),Number(r.hours)]),body.deductions.map(r=>[Number(r.deduction_type_id),Number(r.hours)]));
    assert.deepEqual(lines,[]);return {defects,deductions,lines};
  };
  await checkManualChildren(true,id);
  await assertPendingHistorical('submission');
  const detail=async()=>{
    const res=await h.request('GET','/api/production-temp/'+id,{token:workerToken});
    assert.equal(res.status,200,JSON.stringify(res.body));
    return res.body.data;
  };
  const initial=await detail();
  assert.equal(initial.status,'pending');
  assert.ok(initial.updated_at);
  if(code==='XLBV'){
    const denied=await h.request('PUT','/api/production-temp/'+id,{token:peerToken,body:{note:'unauthorized',expected_updated_at:initial.updated_at}});
    assert.equal(denied.status,403,JSON.stringify(denied.body));
    const deniedReview=await h.request('POST','/api/production-temp/approve-selected',{token:outsiderToken,body:{ids:[id]}});
    assert.equal(deniedReview.status,403,JSON.stringify(deniedReview.body));
  }
  const patch={...body,note:'Synthetic pending correction',expected_updated_at:initial.updated_at};
  const pending=await h.request('PUT','/api/production-temp/'+id,{token:workerToken,body:patch});
  assert.equal(pending.status,200,JSON.stringify(pending.body));
  const edited=await detail();
  await assertPendingHistorical('pending edit');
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
  await assertPendingHistorical('concurrent pending edit');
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
  await assertPendingHistorical('resubmission');await checkManualChildren(true,id);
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
  await assertApprovedHistorical(before,'approval');await checkManualChildren(false,approvedId);
  if(code==='XLBV' && process.env.KTC_XLBV_WORKBOOK_ROUNDTRIP==='1'){
    assert.equal(process.env.NODE_ENV,'test');assert.match(process.env.KTC_IT_DB_NAME,/^ktc_it_/);
    const fs=require('node:fs'),path=require('node:path'),desktop=path.resolve(__dirname,'../../../desktop');
    const ExcelJS=require(path.join(desktop,'node_modules/exceljs'));
    const {buildProcessWorkbookLocal}=require(path.join(desktop,'electron/monthlyWorkbookLocal.cjs'));
    const {readExcelChanges}=require(path.join(desktop,'electron/excelDbSync.cjs'));
    await h.createUser(db,{username:'xlbv-workbook-admin',role:'admin',processCodes:['XLBV']});
    const token=(await h.loginManagement('xlbv-workbook-admin','Passw0rd!x')).token;
    const exportReport=async()=>{
      const exp=await h.request('GET','/api/reports/export-excel/company-data?date='+body.work_date+'&process_codes=XLBV&fresh=1',{token});
      assert.equal(exp.status,200,JSON.stringify(exp.body));
      const payload=exp.body.data, reports=payload.processes.XLBV.reports.filter(r=>Number(r.id)===Number(approvedId));
      assert.equal(reports.length,1);
      assert.deepEqual(['actual_output','tt_ok','tt_ng','actual_time','deduction_time','total_time','standard_output'].map(k=>Number(reports[0][k])),[93,90,3,2,.5,2.5,80]);
      return buildProcessWorkbookLocal({date:body.work_date,processCode:'XLBV',payload:{...payload,processes:{XLBV:{...payload.processes.XLBV,reports}}}});
    };
    const read=async(table,where,args)=>(await db.query('SELECT * FROM ?? WHERE '+where+' ORDER BY id',[table,...args]))[0];
    const snapshot=async()=>({
      parent:(await db.query('SELECT id,worker_id,process_id,source_temp_id,work_date,shift,product_name,standard_output,standard_version_id,total_time,actual_time,deduction_time,actual_output,tt_ok,tt_ng FROM production_reports WHERE id=?',[approvedId]))[0],
      children:await checkManualChildren(false,approvedId),
      versions:await read('report_versions',"report_type='approved' AND report_id=?",[approvedId]),
      semantic:await read('activity_logs',"entity_type='approved_report' AND entity_id=?",[String(approvedId)])
    });
    const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ktc-xlbv-sync-')),file=path.join(dir,'XLBV.xlsx');
    const inspect=async()=>{
      const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(file);
      const sync=wb.getWorksheet('_KTC_SYNC');assert.equal(sync.state,'veryHidden');
      const meta=JSON.parse(sync.getCell('A1').value),sheet=wb.getWorksheet(meta.sheetName);
      const col=k=>meta.columns.find(c=>c.key===k)?.index;
      let row;sheet.eachRow(r=>{if(Number(r.getCell(col('id')).value)===Number(approvedId))row=r;});assert.ok(row);
      assert.equal(Number(sync.getCell('A3').value),Number(approvedId));
      const saved=typeof before.extra_data==='string'?JSON.parse(before.extra_data):before.extra_data;
      assert.equal(saved.xlbv_mapping_v1.version,'xlbv-v1');assert.equal(saved.xlbv_mapping_v1.eligibleHours,2);
      const factor=Number(before.training_percent_snapshot)/100,plan=80*2*factor;
      for(const [key,value] of Object.entries({ok:90,ng:3,output:93,actualTime:2,deductionTime:.5,training:factor}))assert.equal(row.getCell(col(key)).value,value,key);
      assert.equal(row.getCell(col('expectedOutput')).result,plan);assert.equal(typeof row.getCell(col('expectedOutput')).formula,'string');
      if(plan>0){assert.equal(row.getCell(col('achievement')).result,93/plan);assert.equal(typeof row.getCell(col('achievement')).formula,'string');}else assert.equal(row.getCell(col('achievement')).value,null);
      return {wb,row,noteCol:col('note')};
    };
    try{
      fs.writeFileSync(file,(await exportReport()).buffer);
      const baseline=await snapshot();
      const unchanged=await readExcelChanges(file,{readOnly:true});assert.equal(unchanged.managed,true);assert.deepEqual(unchanged.changes,[]);assert.deepEqual(await snapshot(),baseline);
      const {wb,row,noteCol}=await inspect();assert.ok(noteCol);
      const note='XLBV synthetic workbook note';row.getCell(noteCol).value=note;await wb.xlsx.writeFile(file);
      const parsed=await readExcelChanges(file,{readOnly:true});assert.equal(parsed.changes.length,1);assert.equal(parsed.changes[0].id,Number(approvedId));assert.deepEqual(parsed.changes[0].patch,{note});
      const send=actor=>h.request('POST','/api/production/excel-sync',{token:actor,body:{changes:parsed.changes}});
      const denied=await send(outsiderToken);assert.ok(denied.status===403||(denied.status===207&&denied.body.results[0].status===403),JSON.stringify(denied.body));assert.deepEqual(await snapshot(),baseline);
      const imported=await send(token);assert.equal(imported.status,200,JSON.stringify(imported.body));assert.equal(imported.body.succeeded,1);
      const after=await snapshot();assert.deepEqual(after.parent,baseline.parent);assert.deepEqual(after.children,baseline.children);
      assert.deepEqual(after.versions.slice(0,baseline.versions.length),baseline.versions);assert.ok(after.versions.length>baseline.versions.length);
      assert.deepEqual(after.semantic.slice(0,baseline.semantic.length),baseline.semantic);assert.equal(after.semantic.filter(r=>r.action==='REPORT_UPDATED_FROM_EXCEL').length,baseline.semantic.filter(r=>r.action==='REPORT_UPDATED_FROM_EXCEL').length+1);
      const replay=await send(token);assert.equal(replay.status,207,JSON.stringify(replay.body));assert.equal(replay.body.results[0].status,409);assert.deepEqual(await snapshot(),after);
      fs.writeFileSync(file,(await exportReport()).buffer);
      const rebuilt=await inspect();assert.equal(rebuilt.row.getCell(rebuilt.noteCol).value,note);assert.deepEqual((await readExcelChanges(file,{readOnly:true})).changes,[]);assert.deepEqual(await snapshot(),after);
      console.log('XLBV_WORKBOOK_ROUNDTRIP_PASS',JSON.stringify({approvedId,versions:after.versions.length,semantic:after.semantic.length}));
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
    // Refresh optimistic timestamp for the existing lifecycle test after sync.
    const [[fresh]]=await db.query('SELECT updated_at FROM production_reports WHERE id=?',[approvedId]);before.updated_at=fresh.updated_at;
  }
  if(code==='XLBV'){
    const dashboard=await h.request('GET','/api/dashboard/summary?from='+body.work_date+'&to='+body.work_date+'&process_id='+body.process_id,{token:managerToken});
    assert.equal(dashboard.status,200,JSON.stringify(dashboard.body));
    const d=dashboard.body.data;
    assert.deepEqual([d.approved_count,d.total_ok,d.total_ng],[1,90,3]);
    assert.deepEqual([d.worker_performance.actual_worker_hours,d.worker_performance.earned_standard_hours,d.worker_performance.efficiency_percent],[2,null,null]);
    const plan=d.plan_summary.find(r=>Number(r.process_id)===Number(body.process_id));assert.ok(plan);
    const mapped=require('../../../shared/xlbvSavedSummary.cjs').summarizeSaved([before]);
    assert.deepEqual([plan.planned_quantity,plan.planned_minutes,plan.plan_count],[mapped.E4,null,null]);
    assert.equal(d.xlbv_summary.H4,mapped.H4);
    assert.deepEqual([d.worker_summary[0].actual_output,d.worker_summary[0].planned_output,d.worker_summary[0].completion_percent],[93,mapped.E4,mapped.G4===null?null:mapped.G4*100]);
    assert.deepEqual([d.product_summary[0].quantity,d.product_summary[0].planned_quantity],[93,mapped.E4]);
    for(const rows of [d.process_summary,d.daily_summary,d.shift_summary])assert.deepEqual([rows[0].ok,rows[0].ng],[90,3]);
  }
  const assertMapping=(row,eligible=2)=>{
    if(code!=='XLBV')return;
    const {savedMapping,summarizeSaved}=require('../../../shared/xlbvSavedSummary.cjs');
    const m=savedMapping(row);assert.ok(m,'valid saved XLBV mapping');
    assert.equal(m.eligibleHours,eligible);assert.equal(m.classification,'DIRECT');
    const summary=summarizeSaved([row]);assert.equal(summary.E4,m.trainingFactor*eligible*m.hourlyRate);assert.equal(summary.F4,m.output);
    assert.equal(summary.G4,summary.E4>0?m.output/summary.E4:null);
  };
  assertMapping(before);
  const update={...(machine?{}:{...body,tt_ok:Number(before.tt_ok)+1,actual_output:Number(before.actual_output)+1}),note:'Synthetic approved correction',reason:'Synthetic approved review',expected_updated_at:before.updated_at};
  const changed=await h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:update});
  assert.equal(changed.status,200,JSON.stringify(changed.body));
  const [[after]]=await db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]);
  await assertApprovedHistorical(after,'approved edit');
  assertMapping(after);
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
  const beforeNoteChildren=await checkManualChildren(false,approvedId);
  if(['XLBV','SX3'].includes(code)){
    const read=async(table,where,args)=>(await db.query('SELECT * FROM ?? WHERE '+where+' ORDER BY id',[table,...args]))[0];
    const snapshot=async()=>({
      parent:await read('production_reports','id=?',[approvedId]),
      children:await checkManualChildren(false,approvedId),
      versions:await read('report_versions',"report_type='approved' AND report_id=?",[approvedId]),
      actions:await read('report_action_logs',"report_type='approved' AND report_id=?",[approvedId]),
      edits:await read('report_edit_logs',"report_type='approved' AND report_id=?",[approvedId]),
      semantic:await read('activity_logs',"entity_type='approved_report' AND entity_id=?",[String(approvedId)])
    });
    const baseline=await snapshot();
    await db.query("CREATE TRIGGER xlbv_approved_audit_fault BEFORE INSERT ON activity_logs FOR EACH ROW BEGIN IF NEW.action='REPORT_UPDATED' AND NEW.entity_type='approved_report' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='XLBV injected audit failure'; END IF; END");
    let failed;try{failed=await h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:{...update,...(code==='XLBV'?{extra_data:{...body.extra_data,xlbv_mapping_v1:{...body.extra_data.xlbv_mapping_v1,eligibleHours:1}}}:{tt_ok:Number(update.tt_ok)+1,actual_output:Number(update.actual_output)+1}),note:code+' rollback probe',reason:'XLBV injected audit failure',expected_updated_at:raceVersion}});}finally{await db.query('DROP TRIGGER xlbv_approved_audit_fault');}
    assert.equal(failed.status,500,JSON.stringify(failed.body));assert.deepEqual(await snapshot(),baseline,'failed '+code+' edit rolls back parent, children and semantic audit graph');
    if(code==='SX3')console.log('SX3_APPROVED_ROLLBACK_PASS');
  }
  const approvedRace=await Promise.all(['Approved concurrent A','Approved concurrent B'].map(note=>h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:{note,reason:'Synthetic concurrent approved edit',expected_updated_at:raceVersion}})));
  assert.deepEqual(approvedRace.map(result=>result.status).sort((a,b)=>a-b),[200,409],code+' concurrent approved writes');
  const [[winnerRow]]=await db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]);
  await assertApprovedHistorical(winnerRow,'concurrent approved edit');
  assertMapping(winnerRow);
  if(code==='XLBV')assert.deepEqual(await checkManualChildren(false,approvedId),beforeNoteChildren,'note-only edit preserves child identities');
  assert.equal(winnerRow.note,approvedRace[0].status===200?'Approved concurrent A':'Approved concurrent B');
  assert.ok(new Date(winnerRow.updated_at).getTime()>new Date(raceVersion).getTime());
  assert.equal(await approvedAudit(),auditBefore+1);
  for(const key of ['tt_ok','tt_ng','actual_output','total_time','actual_time','deduction_time','training_percent_snapshot','standard_output'])assert.equal(String(winnerRow[key]),String(after[key]),code+' race preserves '+key);
  // Restore the known post-edit snapshot, not an assumed initial version number.
  const [[target]]=await db.query("SELECT id,version_no,snapshot_json FROM report_versions WHERE report_type='approved' AND report_id=? AND version_no=?",[approvedId,Number(changed.body.version)]);
  assert.ok(target,'edit response returns persisted version_no');
  assert.notEqual(Number(target.id),Number(target.version_no));
  const targetVersion=Number(target.version_no);
  const targetSnapshot=typeof target.snapshot_json==='string'?JSON.parse(target.snapshot_json):target.snapshot_json;
  if(machine&&historicalVersionId!==null)assertLines(targetSnapshot.machineLines.map(entry=>entry.line),'persisted snapshot');
  else assertHistorical(targetSnapshot.report,'persisted snapshot');
  assert.equal(targetSnapshot.report.note,after.note);
  assertMapping(targetSnapshot.report);
  assert.ok(Number.isSafeInteger(targetVersion)&&targetVersion>0);
  const restore=(version,expected_updated_at)=>h.request('POST','/api/production/'+approvedId+'/versions/'+version+'/restore',{token:managerToken,body:{expected_updated_at,reason:'Synthetic restore race'}});
  const readApproved=async()=>(await db.query('SELECT * FROM production_reports WHERE id=?',[approvedId]))[0][0];
  const restoreAudit=async()=>Number((await db.query("SELECT COUNT(*) AS n FROM activity_logs WHERE action='REPORT_RESTORED' AND entity_type='approved_report' AND entity_id=?",[String(approvedId)]))[0][0].n);
  const versionCount=async()=>Number((await db.query("SELECT COUNT(*) AS n FROM report_versions WHERE report_type='approved' AND report_id=?",[approvedId]))[0][0].n);
  const preRestoreAudit=await restoreAudit(),preRestoreVersions=await versionCount();
  const restoreRace=await Promise.all([restore(targetVersion,winnerRow.updated_at),restore(targetVersion,winnerRow.updated_at)]);
  assert.deepEqual(restoreRace.map(r=>r.status).sort((a,b)=>a-b),[200,409],code+' concurrent restores');
  const restored=await readApproved();
  await assertApprovedHistorical(restored,'concurrent restore');
  assertMapping(restored);
  assert.equal(restored.note,after.note);
  assert.ok(new Date(restored.updated_at).getTime()>new Date(winnerRow.updated_at).getTime());
  assert.equal(await restoreAudit(),preRestoreAudit+1);
  assert.equal(await versionCount(),preRestoreVersions+2);
  const [[otherTarget]]=await db.query("SELECT version_no FROM report_versions WHERE report_type='approved' AND report_id=? AND JSON_UNQUOTE(JSON_EXTRACT(snapshot_json,'$.report.note'))=? ORDER BY version_no DESC LIMIT 1",[approvedId,winnerRow.note]);
  assert.ok(otherTarget);
  assert.notEqual(Number(otherTarget.version_no),targetVersion);
  const editAuditBefore=await approvedAudit(),restoreAuditBefore=await restoreAudit();
  const mixed=await Promise.all([
    h.request('PUT','/api/production/'+approvedId,{token:managerToken,body:{note:'Mixed race edit winner',reason:'Synthetic edit versus restore',expected_updated_at:restored.updated_at}}),
    restore(Number(otherTarget.version_no),restored.updated_at)
  ]);
  assert.deepEqual(mixed.map(r=>r.status).sort((a,b)=>a-b),[200,409],code+' edit versus restore');
  const final=await readApproved();
  await assertApprovedHistorical(final,'edit versus restore');await checkManualChildren(false,approvedId);
  assert.equal(final.note,mixed[0].status===200?'Mixed race edit winner':winnerRow.note);
  assert.ok(new Date(final.updated_at).getTime()>new Date(restored.updated_at).getTime());
  assert.equal(await approvedAudit(),editAuditBefore+(mixed[0].status===200?1:0));
  assert.equal(await restoreAudit(),restoreAuditBefore+(mixed[1].status===200?1:0));
  for(const key of ['tt_ok','tt_ng','actual_output','total_time','actual_time','deduction_time','training_percent_snapshot','standard_output'])assert.equal(String(final[key]),String(after[key]),code+' restore parity '+key);
  const [[count]]=await db.query('SELECT COUNT(*) AS n FROM production_reports WHERE source_temp_id=?',[id]);
  assert.equal(Number(count.n),1);
  assertMapping(final);
  if(code==='XLBV')console.log('XLBV_MAPPING_VERSION_ROLLBACK_CONCURRENCY_PASS');
}
module.exports={verifyReviewLifecycle};
