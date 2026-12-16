import { roleContext } from './helpers';
import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mysql, validateTarget, verifyIdentity, databaseAuditBarrier, ExcelJS, buildProcessWorkbookLocal, json, fields, value, readApprovedGraph } from './task17-parity-harness';
import { ACCOUNTS, API, currentUiToken, loginManagement, loginWorker, phoneContext, route } from './helpers';
const require=createRequire(import.meta.url);
const {readExcelChanges}=require('../../../desktop/electron/excelDbSync.cjs');
// Independent literal owner-v1 XLBV direct mapping: eligible hours L, not net K.
// SX3 operational plan only; score is explicitly unavailable.
const cases=[
 {code:'XLBV',slug:'bavia',pid:6,worker:'E2E-W1',manager:'e2e-manager',product:'0603',day:1,training:100,net:2,gross:2,cut:0,eligible:1,rate:80,ok:80,plan:80,percent:100,score:25,sheet:'XLBV',okCol:'K',cells:{H:0,J:1,K:80,M:2,P:80,Q:80,R:1,U:0}},
 {code:'XLBV',slug:'bavia',pid:6,worker:'E2E-W1',manager:'e2e-manager',product:'0603',day:2,training:100,net:2,gross:2,cut:0,eligible:0,rate:80,ok:40,plan:0,percent:null,score:null,sheet:'XLBV',okCol:'K',cells:{H:0,J:1,K:40,M:2,P:0,Q:40,U:0}},
 {code:'SX3',slug:'sx3',pid:9,worker:'E2E-LIFE-SX3',manager:'e2e-life-manager',product:'E2ELIFESX3',day:1,training:100,net:2,gross:2,cut:0,eligible:null,rate:100,ok:40,plan:200,percent:20,score:null,sheet:'SẢN XUẤT 3',okCol:'S',cells:{K:2,L:2,M:0,N:200,P:40,Q:.2,S:40,T:0}}
] as const;
for(const c of cases)test('TASK17-E2E-02 '+c.code+' L='+c.eligible+' Browser SQL XLSX',async({browser,request})=>{
 test.setTimeout(180000);
 const target=validateTarget(process.env);expect(target.database).toBe('ktc_it_e2e02');
 const db=await mysql.createConnection(target);
 const mobile=await phoneContext(browser),management=await roleContext(browser),adminContext=await roleContext(browser);
 const dir=await mkdtemp(join(tmpdir(),'ktc-shard-d-'));
 try{
  await verifyIdentity(db,target.database);
  const barrier=databaseAuditBarrier(db);
  const worker=await mobile.newPage(),manager=await management.newPage(),admin=await adminContext.newPage();
  const workerCode=c.worker,product=c.product;
  await loginWorker(worker,workerCode);await worker.goto(route('/worker/process/'+c.slug));
  // Fresh contexts exercise the asynchronous no-draft initialization path.

  await worker.selectOption('#workerWorkDate',{index:c.day});const date=await worker.locator('#workerWorkDate').inputValue();
  await worker.locator('input[name=shift]').first().check({force:true});
  const input=worker.locator('#productName');await expect(input).toBeEnabled({timeout:20000});await input.fill(product);
  await worker.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+product+'$')}).click();
  await worker.locator('[data-worker-time-part="actual-hours"]').fill('2');
  if(c.code==='XLBV'){
    const mapping=worker.getByTestId('xlbv-mapping-fields');
    await mapping.getByLabel('Phân loại công việc').selectOption('DIRECT');
    await mapping.getByLabel('Giờ tính kế hoạch L (giờ)').fill(String(c.eligible));
  }
  await worker.locator('#ttOk').fill(String(c.ok));await worker.locator('#ttOk').blur();
  // Actual saved draft; restore only the same authenticated owner and process.
  await expect.poll(()=>worker.evaluate(({slug,ok,date,product,eligible})=>Object.keys(localStorage).some(k=>{try{const d=JSON.parse(localStorage.getItem(k)||'null');const u=JSON.parse(sessionStorage.getItem('user')||'{}');return d?.process===slug&&d.ownerWorkerId===u.worker_id&&d.ownerWorkerCode===u.worker_code&&Number(d.form?.ttOk)===ok&&d.form?.workDate===date&&d.form?.productName===product&&Number(d.form?.actualTime)===2&&(eligible===null||String(d.form?.xlbvEligibleHours)===String(eligible));}catch{return false;}}),{slug:c.slug,ok:c.ok,date,product,eligible:c.eligible}),{timeout:20000}).toBe(true);
  const resumed=worker.waitForEvent('dialog',{predicate:d=>d.type()==='confirm'&&d.message().includes('BÁO CÁO ĐANG LÀM DỞ')});
  const reload=worker.reload();const dialog=await resumed;expect(dialog.message()).toContain(product);await dialog.accept();await reload;
  await expect(worker.locator('#workerWorkDate')).toHaveValue(date);
  await expect(worker.locator('#productName')).toHaveValue(product);
  await expect(worker.locator('[data-worker-time-part="actual-hours"]')).toHaveValue('2');
  await expect(worker.locator('#ttOk')).toHaveValue(String(c.ok));
  if(c.code==='XLBV'){
    const mapping=worker.getByTestId('xlbv-mapping-fields');
    await expect(mapping.getByLabel('Phân loại công việc')).toHaveValue('DIRECT');
    await expect(mapping.getByLabel('Giờ tính kế hoạch L (giờ)')).toHaveValue(String(c.eligible));
  }
  console.log('TASK17_SHARD_D_DRAFT_RESTORE_PASS '+c.code+' '+c.eligible);
  await loginManagement(manager,{code:c.manager,password:ACCOUNTS.manager.password},/^\/manager/);
  const mh={Authorization:'Bearer '+await currentUiToken(manager)};
  const get=async(url:string,headers:Record<string,string>)=>{const res=await request.get(API+url,{headers});expect(res.status(),await res.text()).toBe(200);return res.json();};
  const listPath='/api/production-temp/pending';
  const listQuery='?date_from='+date+'&date_to='+date+'&page=1&page_size=8&include_meta=1';
  const scopedQuery=listQuery+'&process_id='+ c.pid;
  // Prime the identical role/user/date/filter cache keys before the real POST.
  const warm=await get(listPath+listQuery,mh), warmScoped=await get(listPath+scopedQuery,mh);
  expect(warm.data).toEqual([]);expect(warmScoped.data).toEqual([]);
  const posting=worker.waitForResponse(r=>new URL(r.url()).pathname.replace(/\/$/,'')==='/api/production-temp'&&r.request().method()==='POST');
  await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();const created=await posting;expect(created.status(),await created.text()).toBe(201);
  const body=created.request().postDataJSON();
  expect(fields(body,['total_time','actual_time','deduction_time','standard_output','actual_output','tt_ok','tt_ng'])).toEqual([c.gross,c.net,c.cut,c.rate,c.ok,c.ok,0]);
  if(c.code==='XLBV')expect(body.extra_data.xlbv_mapping_v1).toMatchObject({version:'xlbv-v1',classification:'DIRECT',eligibleHours:c.eligible});
  const assertMapping=(p:any)=>{const m=json(p.extra_data)?.xlbv_mapping_v1;if(c.code==='XLBV')expect(m).toMatchObject({version:'xlbv-v1',classification:'DIRECT',eligibleHours:c.eligible,workerHours:2,hourlyRate:c.rate,trainingFactor:1,output:c.ok,ok:c.ok,ng:0});else expect(m).toBeUndefined();};
  const tempId=Number((await created.json()).id);expect(tempId).toBeGreaterThan(0);
  const ca={requestId:created.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:201};await barrier.wait(ca);

  const wh={Authorization:'Bearer '+await currentUiToken(worker)};
  const pending=(await get('/api/production-temp/'+tempId,wh)).data;
  const [[sqlPending]]=await db.query('SELECT * FROM production_reports_temp WHERE id=?',[tempId]);
  const keys=['total_time','actual_time','deduction_time','standard_output','training_percent_snapshot','actual_output','tt_ok','tt_ng'];
  const expected=[c.gross,c.net,c.cut,c.rate,c.training,c.ok,c.ok,0];
  for(const p of [pending,sqlPending]){expect(fields(p,keys)).toEqual(expected);expect(p.status).toBe('pending');assertMapping(p);}

  expect(String(pending.work_date).slice(0,10)).toBe(date);
  expect(String(body.work_date)).toBe(date);

  const managerId=Number(JSON.parse(await manager.evaluate(()=>sessionStorage.getItem('user')||'{}')).id);
  expect(managerId).toBeGreaterThan(0);
  const [eligible]=await db.query("SELECT pr.id,DATE_FORMAT(pr.work_date,'%Y-%m-%d') AS work_date,pr.process_id,pr.status FROM production_reports_temp pr JOIN workers w ON pr.worker_id=w.id JOIN users u ON w.user_id=u.id JOIN processes p ON pr.process_id=p.id WHERE pr.id=? AND pr.status IN ('pending','need_fix') AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.process_id=pr.process_id AND mp.manager_id=?) AND pr.work_date>=? AND pr.work_date<DATE_ADD(?, INTERVAL 1 DAY)",[tempId,managerId,date,date]);
  expect(eligible).toHaveLength(1);expect(fields(eligible[0],['id','process_id'])).toEqual([tempId,c.pid]);expect(eligible[0].work_date).toBe(date);expect(eligible[0].status).toBe('pending');
  console.log('TASK17_SHARD_D_PENDING_SQL_SCOPE_PASS '+JSON.stringify(eligible[0]));
  const listed=await get(listPath+listQuery,mh);
  const scoped=await get(listPath+scopedQuery,mh);
  expect(scoped.data.map((r:any)=>Number(r.id))).toContain(tempId);
  console.log('TASK17_SHARD_D_WARM_CACHE_INVALIDATION_PASS '+JSON.stringify({date,tempId,process:c.code}));
  expect(listed.data.map((r:any)=>Number(r.id))).toContain(tempId);
  const matchList=(r:any)=>{const u=new URL(r.url());return u.pathname===listPath&&r.request().method()==='GET'&&u.searchParams.get('date_from')===date&&u.searchParams.get('date_to')===date;};
  // Register before navigation, including the case where the default date
  // already equals the desired date and fill does not dispatch a change.
  const observed:any[]=[];manager.on('response',r=>{if(matchList(r))observed.push(r);});
  await manager.goto(route('/manager/reports'));
  const filter=manager.locator('.pending-date-filter input[type=date]');await expect(filter).toHaveCount(1);
  await expect(manager.getByRole('button',{name:'Làm mới danh sách',exact:true})).toBeEnabled({timeout:20000});
  await filter.fill(date);await filter.blur();await expect(filter).toHaveValue(date);
  await expect(manager.getByRole('button',{name:'Làm mới danh sách',exact:true})).toBeEnabled({timeout:20000});
  // Explicit refresh after committed filter, not a fixed delay or fallback ID.
  const loaded=manager.waitForResponse(matchList);
  await manager.getByRole('button',{name:'Làm mới danh sách',exact:true}).click();
  const response=await loaded;expect(response.status(),await response.text()).toBe(200);
  const pageData=await response.json();expect(pageData.data.map((r:any)=>Number(r.id))).toContain(tempId);
  console.log('TASK17_SHARD_D_PENDING_LIST_PASS '+JSON.stringify({date,tempId,pid:pending.process_id,ids:pageData.data.map((r:any)=>r.id)}));
  const row=manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+tempId,exact:true})});await expect(row).toContainText(workerCode);await row.click();
  const approving=manager.waitForResponse(r=>r.url().endsWith('/api/production-temp/approve-selected'));
  await manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+tempId}).getByRole('button',{name:'Duyệt báo cáo',exact:true}).click();
  const approved=await approving;expect(approved.status(),await approved.text()).toBe(200);const ids=(await approved.json()).data.approved_ids;expect(ids).toHaveLength(1);const id=Number(ids[0]);expect(id).toBeGreaterThan(0);
  const aa={requestId:approved.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:200};await barrier.wait(aa);
  const api=(await get('/api/production/'+id,mh)).data,graph=await readApprovedGraph(db,id);
  const pid=Number(pending.process_id),wid=Number(pending.worker_id);
  for(const p of [api,graph.parent]){expect(fields(p,['id','source_temp_id','worker_id','process_id',...keys])).toEqual([id,tempId,wid,pid,...expected]);expect(p.status).toBe('approved');assertMapping(p);}
  expect(graph.lines).toHaveLength(0);expect(graph.deductions).toHaveLength(0);expect(graph.defects).toHaveLength(0);
  const legacy=json(graph.snapshots.find((x:any)=>x.snapshot_type==='approved').snapshot_data),version=json(graph.versions.at(-1).snapshot_json);
  expect(version.schemaVersion).toBe(2);
  for(const snap of [legacy,version]){expect(fields(snap.report,['source_temp_id',...keys])).toEqual([tempId,...expected]);assertMapping(snap.report);}
  const query='date_from='+date+'&date_to='+date+'&process_id='+pid+'&monthly_worker_summary=1';
  const monthly=(await get('/api/production?'+query,mh)).common_process_monthly_summary.find((x:any)=>Number(x.worker_id)===wid);
  expect(fields(monthly,['report_count','actual_output','planned_output','actual_time','total_time','deduction_time','tt_ok','tt_ng'])).toEqual([1,c.ok,c.plan,c.net,c.gross,c.cut,c.ok,0]);
  for(const [key,n] of [['percent',c.percent],['score',c.score]] as const){if(n===null)expect(monthly[key]).toBeNull();else expect(Number(monthly[key])).toBe(n);}
  await loginManagement(admin,ACCOUNTS.admin,/^\/admin/);expect(await currentUiToken(manager)).toBe(mh.Authorization.slice(7));
  const ah={Authorization:'Bearer '+await currentUiToken(admin)};
  const dash=(await get('/api/dashboard/summary?from='+date+'&to='+date+'&process_id='+pid,ah)).data;
  const dw=dash.worker_summary.find((x:any)=>Number(x.worker_id)===wid);
  expect(fields(dw,['actual_output','planned_output','worker_hours'])).toEqual([c.ok,c.plan,c.net]);
  if(c.percent===null)expect(dw.completion_percent).toBeNull();else expect(Number(dw.completion_percent)).toBe(c.percent);
  if(c.code==='XLBV')expect(dw.score).toBe(c.score);else expect(dw.score??null).toBeNull();
  expect(fields(dash,['total_ok','total_ng'])).toEqual([c.ok,0]);
  const payload=(await get('/api/reports/export-excel/company-data?date='+date+'&process_codes='+c.code+'&fresh=1',ah)).data;
  const exports=payload.processes[c.code].reports.filter((x:any)=>Number(x.id)===id);expect(exports).toHaveLength(1);expect(fields(exports[0],keys)).toEqual(expected);
  const built=await buildProcessWorkbookLocal({date,payload,processCode:c.code});
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
  const sync=wb.getWorksheet('_KTC_SYNC');expect(sync.state).toBe('veryHidden');const meta=json(sync.getCell('A1').value);
  expect(meta.sheetName).toBe(c.sheet);expect(meta.processCode).toBe(c.code);
  const sheet=wb.getWorksheet(c.sheet),idCol=meta.columns.find((x:any)=>x.key==='id').index;expect(sheet.getColumn(idCol).hidden).toBe(c.code!=='SX3');
  // SX3 uses the generated company layout, whose reconciliation ID is intentionally visible and last.
  if(c.code==='SX3'){expect(sheet.getCell(5,idCol).value).toBe('ID');expect(idCol).toBe(Math.max(...meta.columns.map((m:any)=>m.index)));}
  const rows:any[]=[];sheet.eachRow((r:any)=>{if(r.getCell(idCol).value===id)rows.push(r);});expect(rows).toHaveLength(1);
  const x=rows[0];expect(x.getCell(c.code==='XLBV'?'C':'B').value).toBe(workerCode);
  for(const [col,n] of Object.entries(c.cells))expect(value(x.getCell(col)),c.code+' '+col).toBeCloseTo(n,8);
  const sr:any[]=[];sync.eachRow((r:any)=>{if(r.getCell('A').value===id)sr.push(r);});expect(sr).toHaveLength(1);
  const original=json(sr[0].getCell('D').value);expect(fields(original,['training_percent','actual_time','tt_ok'])).toEqual([c.training,c.net,c.ok]);
  if(c.code==='XLBV'&&c.eligible===0){
    const ratio=x.getCell('R');
    // ExcelJS reload represents an empty cached formula result as undefined.
    // Require the real guarded formula and exact zero target; never accept numeric zero ratio.
    expect(ratio.type).toBe(ExcelJS.ValueType.Formula);
    expect(ratio.formula).toContain('P'+x.number+'>0');
    expect(ratio.formula).toContain('P'+x.number);
    expect(ratio.formula).toContain('Q'+x.number);
    expect(ratio.formula).toMatch(/,""\)$/);
    expect(value(x.getCell('P'))).toBe(0);
    expect([null,'',undefined]).toContain(value(ratio));
  }
  for(const sh of wb.worksheets)sh.eachRow((r:any)=>r.eachCell((cell:any)=>{expect(cell.type).not.toBe(ExcelJS.ValueType.Error);if(cell.type===ExcelJS.ValueType.Formula){expect(cell.formula).not.toMatch(/#REF!|#NAME\?|_xlfn\./i);expect(cell.result?.error).toBeUndefined();}}));
  const file=join(dir,'actual.xlsx');const read=async()=>{await wb.xlsx.writeFile(file);return readExcelChanges(file,{readOnly:true});};
  const untouched=await read();expect(untouched.managed).toBe(true);expect(untouched.changes).toEqual([]);
  x.getCell(c.okCol).value=0;const changes=(await read()).changes;expect(changes).toHaveLength(1);expect(changes[0].id).toBe(id);expect(changes[0].patch).toEqual({tt_ok:0});expect(changes[0].expected_updated_at).toBeTruthy();
  x.getCell(c.okCol).value=1.5;await expect(read()).rejects.toThrow();
  x.getCell(c.okCol).value=null;await expect(read()).rejects.toThrow();
  expect(await readApprovedGraph(db,id)).toEqual(graph);await barrier.assertPresent(ca);await barrier.assertPresent(aa);
  console.log('TASK17_E2E02_SHARD_D_SQL_XLSX_PASS '+JSON.stringify({code:c.code,id,eligible:c.eligible,gross:c.gross,net:c.net,cut:c.cut,plan:c.plan,output:c.ok,score:c.score}));
 }finally{await rm(dir,{recursive:true,force:true});await db.end();await mobile.close();await management.close();await adminContext.close();}
});
