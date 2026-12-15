import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mysql, validateTarget, verifyIdentity, databaseAuditBarrier, ExcelJS, buildProcessWorkbookLocal, json, fields, value, readApprovedGraph } from './task17-parity-harness';
import { ACCOUNTS, API, currentUiToken, loginManagement, loginWorker, phoneContext, route } from './helpers';
const require=createRequire(import.meta.url);
const {readExcelChanges}=require('../../../desktop/electron/excelDbSync.cjs');
// Literal independent expectations; K2 V=W+F, independent of E.
const cases=[
 {code:'K1',slug:'kiem-1',day:1,training:100,net:2,gross:2,cut:0,shortage:null,ok:190,plan:200,percent:95,score:20,sheet:'KIỂM 1',okCol:'T',cells:{I:0,N:2,O:200,P:190,Q:.95,T:190,U:0}},
 {code:'K2',slug:'kiem-2',day:1,training:50,net:2,gross:2,cut:0,shortage:0,ok:100,plan:100,percent:100,score:25,sheet:'KIỂM 2',okCol:'AD',cells:{D:.5,E:0,F:0,V:2,W:2,Y:100,Z:100,AA:1,AD:100,AE:0}},
 {code:'K2',slug:'kiem-2',day:2,training:50,net:2,gross:2.5,cut:0,shortage:.5,ok:95,plan:100,percent:95,score:20,sheet:'KIỂM 2',okCol:'AD',cells:{D:.5,E:0,F:.5,V:2.5,W:2,Y:100,Z:95,AA:.95,AD:95,AE:0}}
] as const;
for(const c of cases)test('TASK17-E2E-02 '+c.code+' F='+c.shortage+' Browser SQL XLSX',async({browser,request})=>{
 test.setTimeout(180000);
 const target=validateTarget(process.env);expect(target.database).toBe('ktc_it_e2e02');
 const db=await mysql.createConnection(target);
 const mobile=await phoneContext(browser),management=await browser.newContext(),adminContext=await browser.newContext();
 const dir=await mkdtemp(join(tmpdir(),'ktc-inspection-'));
 try{
  await verifyIdentity(db,target.database);
  const barrier=databaseAuditBarrier(db);
  const worker=await mobile.newPage(),manager=await management.newPage(),admin=await adminContext.newPage();
  const workerCode='E2E-LIFE-'+c.code,product='E2ELIFE'+c.code;
  await loginWorker(worker,workerCode);await worker.goto(route('/worker/process/'+c.slug));
  // Fresh contexts exercise the asynchronous no-draft initialization path.
  if(c.code==='K2')await expect(worker.locator('#k2-shortage-hours')).toHaveValue('0',{timeout:20000});
  await worker.selectOption('#workerWorkDate',{index:c.day});const date=await worker.locator('#workerWorkDate').inputValue();
  await worker.locator('input[name=shift]').first().check({force:true});
  const input=worker.locator('#productName');await expect(input).toBeEnabled({timeout:20000});await input.fill(product);
  await worker.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+product+'$')}).click();
  await worker.locator('[data-worker-time-part="actual-hours"]').fill('2');
  if(c.code==='K2'){const f=worker.locator('#k2-shortage-hours');await expect(f).toHaveValue('0');await f.fill(String(c.shortage));await expect(f).toHaveValue(String(c.shortage));}
  else await expect(worker.locator('#k2-shortage-hours')).toHaveCount(0);
  await worker.locator('#ttOk').fill(String(c.ok));await worker.locator('#ttOk').blur();
  const posting=worker.waitForResponse(r=>new URL(r.url()).pathname.replace(/\/$/,'')==='/api/production-temp'&&r.request().method()==='POST');
  await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();const created=await posting;expect(created.status(),await created.text()).toBe(201);
  const body=created.request().postDataJSON();
  expect(fields(body,['total_time','actual_time','deduction_time','standard_output','actual_output','tt_ok','tt_ng'])).toEqual([c.gross,c.net,c.cut,100,c.ok,c.ok,0]);
  if(c.code==='K2')expect(body.extra_data.k2_shortage_hours).toBe(c.shortage);else expect(body.extra_data.k2_shortage_hours).toBeUndefined();
  const tempId=Number((await created.json()).id);expect(tempId).toBeGreaterThan(0);
  const ca={requestId:created.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:201};await barrier.wait(ca);
  const get=async(url:string,headers:Record<string,string>)=>{const res=await request.get(API+url,{headers});expect(res.status(),await res.text()).toBe(200);return res.json();};
  const wh={Authorization:'Bearer '+await currentUiToken(worker)};
  const pending=(await get('/api/production-temp/'+tempId,wh)).data;
  const [[sqlPending]]=await db.query('SELECT * FROM production_reports_temp WHERE id=?',[tempId]);
  const keys=['total_time','actual_time','deduction_time','standard_output','training_percent_snapshot','actual_output','tt_ok','tt_ng'];
  const expected=[c.gross,c.net,c.cut,100,c.training,c.ok,c.ok,0];
  for(const p of [pending,sqlPending]){expect(fields(p,keys)).toEqual(expected);expect(p.status).toBe('pending');expect(json(p.extra_data).k2_shortage_hours??null).toBe(c.shortage);}
  await loginManagement(manager,{code:'e2e-life-manager',password:ACCOUNTS.manager.password},/^\/manager/);
  const mh={Authorization:'Bearer '+await currentUiToken(manager)};
  await manager.goto(route('/manager/reports'));const filter=manager.locator('.pending-date-filter input[type=date]');await expect(filter).toHaveCount(1);await filter.fill(date);await filter.blur();
  const row=manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+tempId,exact:true})});await expect(row).toContainText(workerCode);await row.click();
  const approving=manager.waitForResponse(r=>r.url().endsWith('/api/production-temp/approve-selected'));
  await manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+tempId}).getByRole('button',{name:'Duyệt báo cáo',exact:true}).click();
  const approved=await approving;expect(approved.status(),await approved.text()).toBe(200);const ids=(await approved.json()).data.approved_ids;expect(ids).toHaveLength(1);const id=Number(ids[0]);expect(id).toBeGreaterThan(0);
  const aa={requestId:approved.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:200};await barrier.wait(aa);
  const api=(await get('/api/production/'+id,mh)).data,graph=await readApprovedGraph(db,id);
  const pid=Number(pending.process_id),wid=Number(pending.worker_id);
  for(const p of [api,graph.parent]){expect(fields(p,['id','source_temp_id','worker_id','process_id',...keys])).toEqual([id,tempId,wid,pid,...expected]);expect(p.status).toBe('approved');expect(json(p.extra_data).k2_shortage_hours??null).toBe(c.shortage);}
  expect(graph.lines).toHaveLength(0);expect(graph.deductions).toHaveLength(0);expect(graph.defects).toHaveLength(0);
  const legacy=json(graph.snapshots.find((x:any)=>x.snapshot_type==='approved').snapshot_data),version=json(graph.versions.at(-1).snapshot_json);
  expect(version.schemaVersion).toBe(2);
  for(const snap of [legacy,version]){expect(fields(snap.report,['source_temp_id',...keys])).toEqual([tempId,...expected]);expect(json(snap.report.extra_data).k2_shortage_hours??null).toBe(c.shortage);}
  const query='date_from='+date+'&date_to='+date+'&process_id='+pid+'&monthly_worker_summary=1';
  const monthly=(await get('/api/production?'+query,mh)).inspection_monthly_summary.find((x:any)=>Number(x.worker_id)===wid);
  expect(fields(monthly,['report_count','actual_output','planned_output','percent','score','actual_time','total_time','deduction_time','tt_ok','tt_ng'])).toEqual([1,c.ok,c.plan,c.percent,c.score,c.net,c.gross,c.cut,c.ok,0]);
  await loginManagement(admin,ACCOUNTS.admin,/^\/admin/);expect(await currentUiToken(manager)).toBe(mh.Authorization.slice(7));
  const ah={Authorization:'Bearer '+await currentUiToken(admin)};
  const dash=(await get('/api/dashboard/summary?from='+date+'&to='+date+'&process_id='+pid,ah)).data;
  const dw=dash.worker_summary.find((x:any)=>Number(x.worker_id)===wid);
  expect(fields(dw,['actual_output','planned_output','worker_hours','completion_percent'])).toEqual([c.ok,c.plan,c.net,c.percent]);
  const payload=(await get('/api/reports/export-excel/company-data?date='+date+'&process_codes='+c.code+'&fresh=1',ah)).data;
  const exports=payload.processes[c.code].reports.filter((x:any)=>Number(x.id)===id);expect(exports).toHaveLength(1);expect(fields(exports[0],keys)).toEqual(expected);
  const built=await buildProcessWorkbookLocal({date,payload,processCode:c.code});
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
  const sync=wb.getWorksheet('_KTC_SYNC');expect(sync.state).toBe('veryHidden');const meta=json(sync.getCell('A1').value);
  expect(meta.sheetName).toBe(c.sheet);expect(meta.processCode).toBe(c.code);
  const sheet=wb.getWorksheet(c.sheet),idCol=meta.columns.find((x:any)=>x.key==='id').index;expect(sheet.getColumn(idCol).hidden).toBe(true);
  const rows:any[]=[];sheet.eachRow((r:any)=>{if(r.getCell(idCol).value===id)rows.push(r);});expect(rows).toHaveLength(1);
  const x=rows[0];expect(x.getCell('B').value).toBe(workerCode);
  for(const [col,n] of Object.entries(c.cells))expect(value(x.getCell(col)),c.code+' '+col).toBeCloseTo(n,8);
  const sr:any[]=[];sync.eachRow((r:any)=>{if(r.getCell('A').value===id)sr.push(r);});expect(sr).toHaveLength(1);
  const original=json(sr[0].getCell('D').value);expect(fields(original,['training_percent','actual_time','tt_ok'])).toEqual([c.training,c.net,c.ok]);
  if(c.code==='K2'){expect(original.extra_data.k2_shortage_hours).toBe(c.shortage);expect(x.getCell('W').formula).toBe('V'+x.number+'-F'+x.number);}
  for(const sh of wb.worksheets)sh.eachRow((r:any)=>r.eachCell((cell:any)=>{expect(cell.type).not.toBe(ExcelJS.ValueType.Error);if(cell.type===ExcelJS.ValueType.Formula){expect(cell.formula).not.toMatch(/#REF!|#NAME\?|_xlfn\./i);expect(cell.result?.error).toBeUndefined();}}));
  const file=join(dir,'actual.xlsx');const read=async()=>{await wb.xlsx.writeFile(file);return readExcelChanges(file,{readOnly:true});};
  const untouched=await read();expect(untouched.managed).toBe(true);expect(untouched.changes).toEqual([]);
  x.getCell(c.okCol).value=0;let changes=(await read()).changes;expect(changes).toHaveLength(1);expect(changes[0].id).toBe(id);expect(changes[0].patch).toEqual({tt_ok:0});expect(changes[0].expected_updated_at).toBeTruthy();
  x.getCell(c.okCol).value=1.5;await expect(read()).rejects.toThrow();
  x.getCell(c.okCol).value=null;await expect(read()).rejects.toThrow();
  if(c.code==='K2'&&c.shortage===0){
    const legacyPayload=JSON.parse(JSON.stringify(payload));
    const report=legacyPayload.processes.K2.reports.find((r:any)=>Number(r.id)===id);
    const e=json(report.extra_data);delete e.k2_shortage_hours;report.extra_data=e;
    const legacyBuilt=await buildProcessWorkbookLocal({date,payload:legacyPayload,processCode:'K2'});
    const legacyBook=new ExcelJS.Workbook();await legacyBook.xlsx.load(legacyBuilt.buffer);
    const legacySheet=legacyBook.getWorksheet('KIỂM 2'),legacyMeta=json(legacyBook.getWorksheet('_KTC_SYNC').getCell('A1').value);
    const rr:any[]=[];legacySheet.eachRow((r:any)=>{if(r.getCell(legacyMeta.columns.find((z:any)=>z.key==='id').index).value===id)rr.push(r);});
    expect(rr).toHaveLength(1);expect(rr[0].getCell('F').value).toBeNull();expect(value(rr[0].getCell('W'))).toBe(2);
    console.log('TASK17_E2E02_K2_LEGACY_ABSENT_F_XLSX_PASS');
  }
  expect(await readApprovedGraph(db,id)).toEqual(graph);await barrier.assertPresent(ca);await barrier.assertPresent(aa);
  console.log('TASK17_E2E02_INSPECTION_SQL_XLSX_PASS '+JSON.stringify({code:c.code,id,shortage:c.shortage,gross:c.gross,net:c.net,cut:c.cut,plan:c.plan,output:c.ok,score:c.score}));
 }finally{await rm(dir,{recursive:true,force:true});await db.end();await mobile.close();await management.close();await adminContext.close();}
});
