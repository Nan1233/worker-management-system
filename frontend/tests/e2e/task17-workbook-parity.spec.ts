import { roleContext } from './helpers';
import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import { ACCOUNTS, API, currentUiToken, loginManagement, loginWorker, phoneContext, route } from './helpers';

const require = createRequire(import.meta.url);
const mysql = require('../../../backend/node_modules/mysql2/promise');
const { validateTarget, verifyIdentity } = require('../../../backend/tests/integration/disposableGuard.cjs');
const { databaseAuditBarrier } = require('../../../backend/tests/integration/auditBarrier.cjs');
const ExcelJS = require('../../../desktop/node_modules/exceljs');
const { buildProcessWorkbookLocal } = require('../../../desktop/electron/monthlyWorkbookLocal.cjs');

// Independent literal expectations, NOT production formula imports.
// Workbook1's MAI/DO displayed time is intentionally gross in both columns;
// its row target is untrained visible-hour capacity, not monthly worker plan.
const cases = [
 {code:'MAI',slug:'mai',worker:'E2E-LIFE-MAI',manager:'e2e-mai-manager',machine:'E2EMA',product:'E2EMX',training:50,workerGross:2,workerCut:0,net:2,cut:0.5,gross:2.5,rate:100,ok:100,ng:0,plan:100,percent:100,score:25,capacity:200,sheet:'Mài',cells:{I:.5,J:2,K:2,L:0,AH:200,AI:100,AJ:.5,AM:100,AN:0}},
 {code:'DO',slug:'do',worker:'E2E-LIFE-DO',manager:'e2e-life-manager',machine:'E2ELIFEMDO',product:'E2ELIFEDO',training:100,workerGross:2,workerCut:0,net:2,cut:0,gross:2,rate:100,ok:190,ng:0,plan:200,percent:95,score:20,capacity:200,sheet:'Đo',cells:{H:1,I:2,J:2,K:0,AD:200,AE:190,AF:.95,AI:190,AJ:0}}
] as const;
const json=(v:any)=>typeof v==='string'?JSON.parse(v):v;
const fields=(row:any,keys:string[])=>keys.map(key=>{expect(row[key],key).not.toBeNull();expect(row[key],key).not.toBeUndefined();return Number(row[key]);});
const value=(cell:any)=>cell.type===ExcelJS.ValueType.Formula?cell.result:cell.value;

for(const c of cases) test('TASK17-E2E-02 '+c.code+' browser-origin approved row to real XLSX',async({browser,request})=>{
 test.setTimeout(120000);
 const target=validateTarget(process.env);
 expect(target.database).toBe('ktc_it_e2e02');
 const db=await mysql.createConnection(target);
 const mobile=await phoneContext(browser), management=await roleContext(browser), adminContext=await roleContext(browser);
 try{
  await verifyIdentity(db,target.database);
  const worker=await mobile.newPage(),manager=await management.newPage(),admin=await adminContext.newPage();
  await loginWorker(worker,c.worker);await worker.goto(route('/worker/process/'+c.slug));
  await worker.selectOption('#workerWorkDate',{index:1});
  const date=await worker.locator('#workerWorkDate').inputValue();
  await worker.locator('input[name=shift]').first().check({force:true});
  const choose=async(selector:string,text:string)=>{
   const input=worker.locator(selector);await expect(input).toBeEnabled({timeout:20000});await input.fill(text);
   await worker.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+text+'$')}).click();
  };
  await choose('#machineNo-0',c.machine);await choose('#machineProduct-0',c.product);
  const card=worker.locator('.machine-line').first();
  await card.locator('[data-machine-time-part="hours"]').fill(String(c.net));
  if(c.cut){
   await card.locator('.machine-worker-deduction-box button.worker-dropdown-title').click();
   await card.locator('.machine-worker-deduction-box input[type=checkbox]').first().check();
   const other=card.locator('input[id^="other-deduction-name-"]');
   if(await other.count())await other.fill('Synthetic parity deduction');
   const minutes=card.locator('.machine-worker-deduction-detail-grid input.worker-deduction-input[placeholder="Phút"]');
   await expect(minutes).toHaveCount(1);await minutes.fill(String(c.cut*60));
  }
  await card.locator('.machine-quantity-ok input').fill(String(c.ok));
  const posting=worker.waitForResponse(r=>new URL(r.url()).pathname.replace(/\/$/,'')==='/api/production-temp'&&r.request().method()==='POST');
  await worker.getByRole('button',{name:'Nộp dữ liệu'}).click();
  const created=await posting;expect(created.status(),await created.text()).toBe(201);
  const body=created.request().postDataJSON();
  expect(body.work_date).toBe(date);expect(body.machine_lines).toHaveLength(1);
  expect(fields(body.machine_lines[0],['machine_time_hours','actual_time_hours','deduction_time_hours','ok_quantity','ng_quantity'])).toEqual([c.gross,c.net,c.cut,c.ok,c.ng]);
  expect(fields(body,['total_time','actual_time','deduction_time'])).toEqual([c.workerGross,c.net,c.workerCut]);
  const tempId=Number((await created.json()).id);expect(tempId).toBeGreaterThan(0);
  const barrier=databaseAuditBarrier(db);
  const createAudit={requestId:created.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:201};
  await barrier.wait(createAudit);
  const get=async(url:string,headers:Record<string,string>)=>{
   const res=await request.get(API+url,{headers});expect(res.status(),await res.text()).toBe(200);return res;
  };
  const wh={Authorization:'Bearer '+await currentUiToken(worker)};
  const pending=(await (await get('/api/production-temp/'+tempId,wh)).json()).data;
  expect(pending.status).toBe('pending');expect(Number(pending.tt_ok)).toBe(c.ok);
  const pendingLine=pending.machine_lines[0];expect(Number(pendingLine.standard_version_id)).toBeGreaterThan(0);
  if(c.code==='MAI'){
   const [[p]]=await db.query('SELECT * FROM production_reports_temp WHERE id=?',[tempId]);
   const [ls]=await db.query('SELECT * FROM production_temp_machine_lines WHERE temp_report_id=?',[tempId]);
   expect(ls).toHaveLength(1);
   expect(fields(p,['total_time','actual_time','deduction_time']),'pending DB parent').toEqual([2,2,0]);
   expect(fields(pending,['total_time','actual_time','deduction_time']),'pending API parent').toEqual([2,2,0]);
   for(const line of [ls[0],pendingLine])expect(fields(line,['machine_time_hours','deduction_time_hours','standard_output'])).toEqual([2.5,.5,100]);
   expect(json(ls[0].deductions_json).map((x:any)=>Number(x.hours))).toEqual([.5]);
  }
  await loginManagement(manager,{code:c.manager,password:ACCOUNTS.manager.password},/^\/manager/);
  const mh={Authorization:'Bearer '+await currentUiToken(manager)};
  const pid=Number(pending.process_id),workerId=Number(pending.worker_id);
  const dashboardUrl='/api/dashboard/summary?from='+date+'&to='+date+'&process_id='+pid;
  // Warm the same actor/key before approval, then require immediate MISS.
  const warm=await get(dashboardUrl,mh);const warmData=(await warm.json()).data;
  expect((await get(dashboardUrl,mh)).headers()['x-ktc-cache']).toBe('HIT');
  await manager.goto(route('/manager/reports'));await manager.getByRole('button',{name:'Tháng này'}).click();
  const row=manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+tempId,exact:true})});
  await expect(row).toContainText(c.worker);await row.click();
  const approving=manager.waitForResponse(r=>r.url().endsWith('/api/production-temp/approve-selected'));
  await manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+tempId}).getByRole('button',{name:'Duyệt báo cáo',exact:true}).click();
  const approved=await approving;expect(approved.status(),await approved.text()).toBe(200);
  const ids=(await approved.json()).data.approved_ids;expect(ids).toHaveLength(1);
  const id=Number(ids[0]);expect(id).toBeGreaterThan(0);
  const approveAudit={requestId:approved.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:200};
  await barrier.wait(approveAudit);
  const api=(await (await get('/api/production/'+id,mh)).json()).data;
  expect(api.status).toBe('approved');expect(Number(api.source_temp_id)).toBe(tempId);
  const readGraph=async()=>{
   const [[parent]]=await db.query('SELECT * FROM production_reports WHERE id=?',[id]);
   const [lines]=await db.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY id',[id]);
   const [versions]=await db.query("SELECT * FROM report_versions WHERE report_type='approved' AND report_id=? ORDER BY version_no",[id]);
   const [snapshots]=await db.query('SELECT * FROM production_report_snapshots WHERE report_id=? ORDER BY id',[id]);
   const [deductions]=await db.query('SELECT * FROM production_report_deductions WHERE report_id=? ORDER BY id',[id]);
   const [defects]=await db.query('SELECT * FROM production_report_defects WHERE report_id=? ORDER BY id',[id]);
   return {parent,lines,versions,snapshots,deductions,defects};
  };
  const graph=await readGraph();expect(graph.parent.status).toBe('approved');
  const parentKeys=['source_temp_id','worker_id','process_id','total_time','actual_time','deduction_time','standard_output','training_percent_snapshot','actual_output','tt_ok','tt_ng'];
  const parentExpected=[tempId,workerId,pid,c.workerGross,c.net,c.workerCut,c.rate,c.training,c.ok,c.ok,c.ng];
  expect(fields(graph.parent,parentKeys)).toEqual(parentExpected);
  expect(fields(api,parentKeys)).toEqual(parentExpected);
  expect(graph.lines).toHaveLength(1);expect(api.machine_lines).toHaveLength(1);
  const lineKeys=['id','standard_version_id','machine_time_hours','deduction_time_hours','standard_output','ok_quantity','ng_quantity','counted_output'];
  const lineId=Number(graph.lines[0].id);expect(lineId).toBeGreaterThan(0);
  const lineExpected=[lineId,Number(pendingLine.standard_version_id),c.gross,c.cut,c.rate,c.ok,c.ng,c.ok];
  expect(fields(graph.lines[0],lineKeys)).toEqual(lineExpected);expect(fields(api.machine_lines[0],lineKeys)).toEqual(lineExpected);
  expect(graph.lines[0].machine_code).toBe(c.machine);expect(graph.lines[0].product_code).toBe(c.product);
  expect(graph.versions.length).toBeGreaterThan(0);expect(graph.snapshots.length).toBeGreaterThan(0);
  const legacy=graph.snapshots.find((x:any)=>x.snapshot_type==='approved');expect(legacy).toBeTruthy();
  expect(fields(json(legacy.snapshot_data).report,parentKeys)).toEqual(parentExpected);
  expect(json(legacy.snapshot_data).machineLines).toHaveLength(1);
  if(c.code==='MAI'){
   expect(fields(json(legacy.snapshot_data).machineLines[0],lineKeys.slice(1))).toEqual(lineExpected.slice(1));
   expect(json(graph.lines[0].deductions_json).map((x:any)=>Number(x.hours))).toEqual([.5]);
  }
  const snapshot=json(graph.versions.at(-1).snapshot_json);
  expect(snapshot.schemaVersion).toBe(2);expect(fields(snapshot.report,parentKeys)).toEqual(parentExpected);
  expect(snapshot.machineLines).toHaveLength(1);expect(fields(snapshot.machineLines[0].line,lineKeys.slice(1))).toEqual(lineExpected.slice(1));
  if(c.code==='MAI')expect(json(snapshot.machineLines[0].line.deductions_json).map((x:any)=>Number(x.hours))).toEqual([.5]);
  const query='date_from='+date+'&date_to='+date+'&process_id='+pid+'&monthly_worker_summary=1';
  const monthly=(await (await get('/api/production?'+query,mh)).json()).mai_do_monthly_summary.find((x:any)=>Number(x.worker_id)===workerId&&x.process_code===c.code);
  expect(monthly).toBeTruthy();
  expect(fields(monthly,['report_count','actual_output','planned_output','percent','score','actual_time','total_time','deduction_time','tt_ok','tt_ng'])).toEqual([1,c.ok,c.plan,c.percent,c.score,c.net,c.workerGross,c.workerCut,c.ok,c.ng]);
  const dashRes=await get(dashboardUrl,mh);expect(dashRes.headers()['x-ktc-cache']).toBe('MISS');
  const dash=(await dashRes.json()).data;expect(dash.approved_count).toBe(warmData.approved_count+1);
  const d=dash.worker_summary.find((x:any)=>Number(x.worker_id)===workerId);
  expect(fields(d,['actual_output','planned_output','worker_hours','completion_percent'])).toEqual([c.ok,c.plan,c.net,c.percent]);
  expect(fields(dash.machine_performance,['total_machine_hours','saved_line_deduction_hours','counted_output'])).toEqual([c.gross,c.cut,c.ok]);
  expect((await get(dashboardUrl,mh)).headers()['x-ktc-cache']).toBe('HIT');
  await loginManagement(admin,ACCOUNTS.admin,/^\/admin/);
  expect(await currentUiToken(manager)).toBe(mh.Authorization.slice(7));
  const ah={Authorization:'Bearer '+await currentUiToken(admin)};
  const payload=(await (await get('/api/reports/export-excel/company-data?date='+date+'&process_codes='+c.code+'&fresh=1',ah)).json()).data;
  const exported=payload.processes[c.code].reports.filter((x:any)=>Number(x.id)===id);
  expect(exported).toHaveLength(1);expect(fields(exported[0],parentKeys)).toEqual(parentExpected);
  if(c.code==='MAI'){
   expect(exported[0].machineLines).toHaveLength(1);
   expect(fields(exported[0].machineLines[0],lineKeys)).toEqual(lineExpected);
   expect(json(exported[0].machineLines[0].deductions_json).map((x:any)=>Number(x.hours))).toEqual([.5]);
  }
  const built=await buildProcessWorkbookLocal({date,payload,processCode:c.code});
  expect(Buffer.isBuffer(built.buffer)).toBe(true);
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
  const sync=wb.getWorksheet('_KTC_SYNC');expect(sync.state).toBe('veryHidden');
  const meta=json(sync.getCell('A1').value);expect(meta.processCode).toBe(c.code);expect(meta.sheetName).toBe(c.sheet);
  const sheet=wb.getWorksheet(c.sheet),idColumn=meta.columns.find((x:any)=>x.key==='id').index;
  expect(sheet.getColumn(idColumn).hidden).toBe(true);
  const rows:any[]=[];sheet.eachRow((r:any)=>{if(r.getCell(idColumn).value===id)rows.push(r);});
  expect(rows).toHaveLength(1);const x=rows[0];expect(x.getCell('C').value).toBe(c.worker);
  for(const [col,expected] of Object.entries(c.cells))expect(value(x.getCell(col)),c.code+' '+col).toBeCloseTo(expected,8);
  if(c.code==='MAI'){
   const physical=wb.getWorksheet('_KTC_MAI_MACHINE_LINES');expect(physical.state).toBe('veryHidden');
   const rows:any[]=[];physical.eachRow((r:any)=>{if(r.getCell(1).value===id)rows.push(r);});
   expect(rows).toHaveLength(1);
   expect([1,2,3,4,5,6,7,8].map(n=>rows[0].getCell(n).value)).toEqual([id,lineId,c.machine,c.product,2.5,.5,2,100]);
  }
  const metadataRows:any[]=[];sync.eachRow((r:any)=>{if(r.getCell('A').value===id)metadataRows.push(r);});
  expect(metadataRows).toHaveLength(1);const original=json(metadataRows[0].getCell('D').value);
  expect(fields(original,['training_percent','actual_time','tt_ok'])).toEqual([c.training,c.net,c.ok]);
  expect(metadataRows[0].getCell('B').value).toBeTruthy();
  for(const sh of wb.worksheets)sh.eachRow((r:any)=>r.eachCell((cell:any)=>{
   expect(cell.type,sh.name+'!'+cell.address).not.toBe(ExcelJS.ValueType.Error);
   if(cell.type===ExcelJS.ValueType.Formula){expect(cell.formula).not.toMatch(/#REF!|#NAME\?|_xlfn\./i);expect(cell.result?.error).toBeUndefined();}
  }));
  expect(await readGraph()).toEqual(graph);
  await barrier.assertPresent(createAudit);await barrier.assertPresent(approveAudit);
  console.log('TASK17_E2E02_BROWSER_DB_XLSX_PASS '+c.code+' '+JSON.stringify({id,lineId,net:c.net,gross:c.gross,cut:c.cut,rate:c.rate,plan:c.plan,output:c.ok,score:c.score,workbookCapacity:c.capacity}));
 }finally{await db.end();await mobile.close();await management.close();await adminContext.close();}
});
