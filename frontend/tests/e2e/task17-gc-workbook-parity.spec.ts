import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { mysql, validateTarget, verifyIdentity, databaseAuditBarrier, ExcelJS, buildProcessWorkbookLocal, json, fields, value, readApprovedGraph } from './task17-parity-harness';
import { ACCOUNTS, API, currentUiToken, hashPath, loginManagement, loginWorker, phoneContext, route } from './helpers';

// Independent literal oracle. No imports from production accounting/calculation code.
// Test-only shared-machine setup is performed by the guarded disposable harness.
const product = 'E2EGC17';
const workers = [
  { code:'E2E-GC-A', training:100, gross:4, deduction:1, initialOk:60, finalOk:60, participation:4 },
  { code:'E2E-GC-B', training:50, gross:4, deduction:2, initialOk:80, finalOk:80, participation:4 },
];
// Only the shared configuration owns a physical event; independent machines own saved lines.
type Headers = Record<string,string>;
const numbers=(row:any,keys:string[])=>keys.map(k=>{expect(row[k],k).not.toBeNull();expect(row[k],k).not.toBeUndefined();return Number(row[k]);});
const extra=(row:any)=>typeof row.extra_data==='string'?JSON.parse(row.extra_data):row.extra_data;
async function get(request:APIRequestContext,url:string,headers:Headers) {
  const r=await request.get(API+url,{headers});expect(r.status(),await r.text()).toBe(200);return r.json();
}
const read=async(request:APIRequestContext,url:string,headers:Headers)=>(await get(request,url,headers)).data;
async function choose(page:Page,selector:string,value:string){
  const input=page.locator(selector);await expect(input).toBeEnabled({timeout:20000});await input.fill(value);
  await page.locator('.autocomplete-menu .autocomplete-option-main').filter({hasText:new RegExp('^'+value+'$')}).click();
}
async function waitMutation(page:Page,path:string,method:string,action:()=>Promise<void>){
  const promise=page.waitForResponse(r=>new URL(r.url()).pathname.replace(/\/$/,'')===path&&r.request().method()===method);
  await action();return promise;
}
// All three scenarios run in one worker against the same disposable database.
const completedDates=new Map<string,string>();
for(const scenario of [{name:'shared',machine:'5',count:2,physicalGross:8,physicalCut:.5,physicalOk:140},{name:'ordinary',machine:'E2EGC-N',count:1,physicalGross:4,physicalCut:1,physicalOk:60},{name:'automatic',machine:'6',count:1,physicalGross:4,physicalCut:0,physicalOk:60}] as const) test('TASK17-E2E-02 GC '+scenario.name+' SQL XLSX parity',async({browser,request})=>{
  const machine=scenario.machine;
  const shared=scenario.name==='shared';
  const selected=workers.slice(0,scenario.count).map(w=>({...w,lineCut:scenario.name==='automatic'?0:w.deduction}));
  const target=validateTarget(process.env);expect(target.database).toBe('ktc_it_e2e02');
  const db=await mysql.createConnection(target);
  test.setTimeout(180000);
  const mobileA=await phoneContext(browser),mobileB=await phoneContext(browser);
  const management=await browser.newContext({viewport:{width:1440,height:900}});
  // Each authenticated account owns its cookie jar and origin storage.
  const adminContext=await browser.newContext({viewport:{width:1440,height:900}});
  try{
    await verifyIdentity(db,target.database);
    const barrier=databaseAuditBarrier(db);const audits:any[]=[];
    const pages=[await mobileA.newPage(),await mobileB.newPage()],manager=await management.newPage();
    const ids:number[]=[],wh:Headers[]=[],pending:any[]=[];
    let date='';
    for(const [i,w] of selected.entries()){
      const page=pages[i];await loginWorker(page,w.code);await page.goto(route('/worker/process/cat-long'));
      await page.selectOption('#workerWorkDate',{index:scenario.name==='shared'?1:scenario.name==='ordinary'?2:3});
      const chosen=await page.locator('#workerWorkDate').inputValue();if(i===0)date=chosen;else expect(chosen).toBe(date);
      await page.locator('input[name=shift][value=A]').check({force:true});
      await page.getByRole('button',{name:'Lồng',exact:true}).click();
      await page.getByRole('button',{name:'Máy',exact:true}).click();
      await choose(page,'#machineNo-0',machine);await choose(page,'#machineProduct-0',product);
      const card=page.locator('.machine-line').first();
      await card.locator('[data-machine-time-part="hours"]').fill(String(w.participation-w.lineCut));
      // The legacy line deduction supplies participation gross/net; the separately
      // entered worker-group deduction and physical event are checked independently.
      if(w.lineCut>0){
      await card.locator('.machine-worker-deduction-box button').first().click();
      const option=card.locator('.machine-worker-deduction-box input[type=checkbox]').first();
      await expect(option).toBeVisible();await option.check();
      const minutes=card.locator('input.worker-deduction-input[placeholder="Phút"]');
      await expect(minutes).toHaveCount(1);await minutes.fill(String(w.lineCut*60));
      }
      await card.locator('.machine-quantity-ok input').fill(String(w.initialOk));
      await page.locator('#gc-worker-total-hours').fill(String(w.gross));
      await page.locator('#gc-worker-deduction-hours').fill(String(w.deduction));
      await page.clock.install();
      const created=await waitMutation(page,'/api/production-temp','POST',()=>page.getByRole('button',{name:'Nộp dữ liệu'}).click());
      expect(created.status(),await created.text()).toBe(201);
      const payload=created.request().postDataJSON();
      expect(numbers(payload,['worker_total_hours','worker_deduction_hours'])).toEqual([w.gross,w.deduction]);
      expect(payload.machine_lines).toHaveLength(1);
      expect(numbers(payload.machine_lines[0],['machine_time_hours','deduction_time_hours','ok_quantity'])).toEqual([w.participation,w.lineCut,w.initialOk]);
      const id=Number((await created.json()).id);expect(id).toBeGreaterThan(0);ids.push(id);
      const audit={requestId:created.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:201};await barrier.wait(audit);audits.push(audit);
      wh.push({Authorization:'Bearer '+await currentUiToken(page)});
      const row=await read(request,'/api/production-temp/'+id,wh[i]);expect(row.status).toBe('pending');
      expect(row.machine_lines).toHaveLength(1);expect(row.machine_lines[0].product_code).toBe(product);
      expect(numbers(row,['training_percent_snapshot'])).toEqual([w.training]);pending.push(row);
    }
    expect(new Set(ids).size).toBe(scenario.count);
    expect(new Set(pending.map(r=>Number(r.worker_id))).size).toBe(scenario.count);
    expect(new Set(pending.map(r=>extra(r).gc_group_request_id)).size).toBe(scenario.count);
    await loginManagement(manager,{code:'e2e-gc-manager',password:ACCOUNTS.manager.password},/^\/manager/);
    const mh={Authorization:'Bearer '+await currentUiToken(manager)};
    async function group(i:number,source:'pending'|'approved'){
      const prefix=source==='pending'?'production-temp':'production';
      const g=await read(request,'/api/'+prefix+'/gc-groups/'+pending[i].worker_id+'?request_id='+encodeURIComponent(extra(pending[i]).gc_group_request_id),mh);
      expect(numbers(g,['worker_total_hours','worker_deduction_hours'])).toEqual([workers[i].gross,workers[i].deduction]);
      expect(Number(g.group_version)).toBe(1);return g;
    }
    for(let i=0;i<selected.length;i++)await group(i,'pending');
    async function openPending(id:number){
      await manager.goto(route('/manager/report/'+id+'?source=pending'));
      const panel=manager.locator('.machine-event-card');
      await expect(panel).toHaveCount(1,{timeout:20000});return panel;
    }
    const events='/api/machine-production-events';
    let eventId:number|null=null;
    if(shared){
    let panel=await openPending(ids[0]);
    await panel.getByLabel('Physical OK',{exact:true}).fill(String(scenario.physicalOk));
    await panel.getByLabel('Machine hours',{exact:true}).fill(String(scenario.physicalGross));
    if(scenario.physicalCut!==null)await panel.getByLabel('Khấu trừ vật lý (giờ)',{exact:true}).fill(String(scenario.physicalCut));
    const eventCreated=await waitMutation(manager,events,'POST',()=>panel.getByRole('button',{name:'Tạo event từ dòng này'}).click());
    expect(eventCreated.status(),await eventCreated.text()).toBe(201);
    const createdEvent=(await eventCreated.json()).data;
    expect(createdEvent.exclude_kqd_from_tt_snapshot).toBe(0);
    expect(createdEvent.physical_deduction_hours==null?null:Number(createdEvent.physical_deduction_hours)).toBe(scenario.physicalCut);
    eventId=Number(createdEvent.id);expect(eventId).toBeGreaterThan(0);
    if(scenario.count===2){
    panel=await openPending(ids[1]);
    await panel.getByLabel('Existing event ID').fill(String(eventId));
    const linked=await waitMutation(manager,events+'/'+eventId+'/link-participants','POST',()=>panel.getByRole('button',{name:'Liên kết event có sẵn'}).click());
    expect(linked.status(),await linked.text()).toBe(200);
    expect(Number((await linked.json()).data.id)).toBe(eventId);
    }
    panel=await openPending(ids.at(-1)!);
    const eventApproval=await waitMutation(manager,events+'/'+eventId+'/approve','POST',()=>panel.getByRole('button',{name:'Duyệt event',exact:true}).click());
    expect(eventApproval.status(),await eventApproval.text()).toBe(200);
    }else{
      expect(pending[0].machine_lines[0].machine_event_id??null).toBeNull();
    }
    const approvedIds:number[]=[];
    for(const id of ids){
      await manager.goto(route('/manager/reports'));const dateFilter=manager.locator('.pending-date-filter input[type=date]');await expect(dateFilter).toHaveCount(1);await dateFilter.fill(date);await dateFilter.blur();await expect(dateFilter).toHaveValue(date);
      const row=manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+id,exact:true})});
      await expect(row).toBeVisible({timeout:20000});await row.click();
      const detail=manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+id});
      const approving=await waitMutation(manager,'/api/production-temp/approve-selected','POST',()=>detail.getByRole('button',{name:'Duyệt báo cáo',exact:true}).click());
      expect(approving.status(),await approving.text()).toBe(200);
      const result=await approving.json();expect(result.data.approved_ids).toHaveLength(1);approvedIds.push(Number(result.data.approved_ids[0]));
      const audit={requestId:approving.headers()['x-request-id'],entityType:'temp_report',entityId:null,action:'CREATE',status:200};await barrier.wait(audit);audits.push(audit);
    }
    expect(new Set(approvedIds).size).toBe(scenario.count);
    const approvedRows=await Promise.all(approvedIds.map(id=>read(request,'/api/production/'+id,mh)));
    const lineIds=approvedRows.map(r=>Number(r.machine_lines[0].id));expect(new Set(lineIds).size).toBe(scenario.count);
    const admin=await adminContext.newPage();await loginManagement(admin,ACCOUNTS.admin,/^\/admin/);
    const ah={Authorization:'Bearer '+await currentUiToken(admin)};
    // Prove both original sessions remain valid after the other account logs in.
    // Do not re-login or replace tokens on 401; a session failure must fail CI.
    expect(admin.context()).not.toBe(manager.context());
    expect(await currentUiToken(manager)).toBe(mh.Authorization.slice(7));
    expect(ah.Authorization).not.toBe(mh.Authorization);
    await read(request,'/api/production/'+approvedIds[0],mh);
    await read(request,'/api/dashboard/summary?from='+date+'&to='+date+'&process_id=1',ah);
    console.log('TASK17_E2E01_ISOLATED_SESSIONS_PASS');
    const graphs=await Promise.all(approvedIds.map(id=>readApprovedGraph(db,id)));
    const readState=async()=>{
      const [events]=await db.query('SELECT * FROM machine_production_events WHERE process_id=1 AND work_date=? AND machine_code=?',[date,machine]);
      const groups=await Promise.all(pending.map(async p=>{const [rows]=await db.query('SELECT * FROM gc_worker_report_groups WHERE worker_id=? AND gc_group_request_id=?',[p.worker_id,Buffer.from(extra(p).gc_group_request_id)]);return rows;}));
      return {events,groups,graphs:await Promise.all(approvedIds.map(id=>readApprovedGraph(db,id)))};
    };
    const state=await readState();expect(state.events).toHaveLength(shared?1:0);
    if(shared){
    const event=state.events[0];expect(fields(event,['id','machine_time_hours','physical_ok_quantity','physical_ng_quantity','physical_counted_output','standard_output'])).toEqual([eventId,scenario.physicalGross,scenario.physicalOk,0,scenario.physicalOk,100]);
    expect(event.physical_deduction_hours===null?null:Number(event.physical_deduction_hours)).toBe(scenario.physicalCut);
    }
    for(const [i,g] of graphs.entries()){
      const w=selected[i],id=approvedIds[i],api=approvedRows[i];
      expect(g.parent.status).toBe('approved');expect(fields(g.parent,['id','source_temp_id','training_percent_snapshot','tt_ok','tt_ng','actual_output'])).toEqual([id,ids[i],w.training,w.initialOk,0,w.initialOk]);
      expect(g.lines).toHaveLength(1);const line=g.lines[0];
      const keys=['machine_time_hours','deduction_time_hours','standard_output','ok_quantity','ng_quantity','counted_output'];
      const expected=[4,w.lineCut,100,w.initialOk,0,w.initialOk];
      for(const saved of [line,api.machine_lines[0]])expect(saved.machine_event_id==null?null:Number(saved.machine_event_id)).toBe(eventId);
      expect(fields(line,keys)).toEqual(expected);expect(fields(api.machine_lines[0],keys)).toEqual(expected);
      expect(Number(line.id)).toBe(lineIds[i]);expect(Number(line.standard_version_id)).toBeGreaterThan(0);
      expect(state.groups[i]).toHaveLength(1);expect(fields(state.groups[i][0],['worker_total_hours','worker_deduction_hours','group_version'])).toEqual([4,w.deduction,1]);
      const legacy=json(g.snapshots.find((x:any)=>x.snapshot_type==='approved').snapshot_data);
      const version=json(g.versions.at(-1).snapshot_json);expect(version.schemaVersion).toBe(2);
      for(const snapshot of [legacy,version]){expect(fields(snapshot.report,['source_temp_id','training_percent_snapshot','tt_ok','tt_ng'])).toEqual([ids[i],w.training,w.initialOk,0]);expect(snapshot.machineLines).toHaveLength(1);}
      expect(fields(legacy.machineLines[0],keys)).toEqual(expected);expect(fields(version.machineLines[0].line,keys)).toEqual(expected);
      for(const saved of [legacy.machineLines[0],version.machineLines[0].line])expect(saved.machine_event_id==null?null:Number(saved.machine_event_id)).toBe(eventId);
    }
    const monthly=await get(request,'/api/production?date_from='+date+'&date_to='+date+'&process_id=1&monthly_worker_summary=1',mh);
    const dashboard=await read(request,'/api/dashboard/summary?from='+date+'&to='+date+'&process_id=1',ah);
    for(const [i,w] of selected.entries()){
      // Locked E2E-01 monthly projection owns participation, not attendance.
      // SQL group assertion above independently retains attendance 4/1 (net3).
      // For automatic, saved participation 4/0 earns KH400 at 100% training.
      const expected=[4,w.lineCut,scenario.name==='automatic'?400:i===0?300:100,w.initialOk];
      for(const summary of [monthly.gc_monthly_summary,dashboard.gc_monthly_summary]){
        const row=summary.find((x:any)=>Number(x.worker_id)===Number(pending[i].worker_id));
        expect(fields(row,['worker_hours','worker_deduction_hours','planned_output','actual_output'])).toEqual(expected);
        expect(Number(row.percent)).toBeCloseTo(w.initialOk/expected[2]*100,8);
      }
    }
    const month=monthly.gc_machine_monthly_summary.find((x:any)=>x.year_month===date.slice(0,7));
    expect(fields(month,['machine_hours','machine_deduction_hours','net_machine_hours'])).toEqual([scenario.physicalGross,scenario.physicalCut,scenario.physicalGross-scenario.physicalCut]);
    expect(fields(dashboard.machine_performance,['gross_machine_hours','counted_output','total_ok','total_ng','machine_count','machine_line_count'])).toEqual([scenario.physicalGross,scenario.physicalOk,scenario.physicalOk,0,1,1]);
    const machineSummary=dashboard.machine_summary.find((x:any)=>x.machine_code===machine);expect(fields(machineSummary,['run_count','counted_output','ok','ng'])).toEqual([1,scenario.physicalOk,scenario.physicalOk,0]);
    expect(dashboard.machine_performance.physical_deduction_hours===null?null:Number(dashboard.machine_performance.physical_deduction_hours)).toBe(scenario.physicalCut);
    const payload=await read(request,'/api/reports/export-excel/company-data?date='+date+'&process_codes=GC&fresh=1',ah);
    const gc=payload.processes.GC;
    const reports=gc.reports.filter((r:any)=>approvedIds.includes(Number(r.id)));
    expect(reports).toHaveLength(scenario.count);
    expect(reports.reduce((n:number,r:any)=>n+Number(r.machineAccounting.grossHours),0)).toBe(scenario.physicalGross);
    expect((gc.physicalMachineEvents||[]).filter((e:any)=>Number(e.id)===eventId)).toHaveLength(shared?1:0);
    expect(reports.map((r:any)=>r.machineAccounting.source)).toEqual(Array(scenario.count).fill(shared?'MACHINE_EVENT':'MACHINE_LINE'));
    expect(reports.reduce((n:number,r:any)=>n+Number(r.machineAccounting.deductionHours),0)).toBe(scenario.physicalCut);
    const built=await buildProcessWorkbookLocal({date,payload,processCode:'GC'});
    const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
    const sync=wb.getWorksheet('_KTC_SYNC');expect(sync.state).toBe('veryHidden');
    const meta=json(sync.getCell('A1').value),sheet=wb.getWorksheet(meta.sheetName);
    expect(meta.processCode).toBe('GC');expect(meta.sheetName).toBe('Gia công');
    const idCol=meta.columns.find((x:any)=>x.key==='id').index;expect(sheet.getColumn(idCol).hidden).toBe(true);
    for(const [i,id] of approvedIds.entries()){
      const rows:any[]=[];sheet.eachRow((r:any)=>{if(r.getCell(idCol).value===id)rows.push(r);});expect(rows).toHaveLength(1);
      const w=selected[i],row=rows[0],capacity=i===0?400:200;
      expect(row.getCell('C').value).toBe(w.code);
      for(const [col,n] of Object.entries({E:w.training/100,H:4,I:4,J:w.lineCut,AB:capacity,AC:w.initialOk,AD:w.initialOk/capacity,AF:w.initialOk,AG:0}))expect(value(row.getCell(col)),scenario.name+' '+col).toBeCloseTo(n,8);
      const syncRows:any[]=[];sync.eachRow((r:any)=>{if(r.getCell('A').value===id)syncRows.push(r);});expect(syncRows).toHaveLength(1);expect(syncRows[0].getCell('B').value).toBeTruthy();
    }
    const phys=wb.getWorksheet('_KTC_MACHINE_EVENTS');expect(phys.state).toBe('veryHidden');
    const eventRows:any[]=[];phys.eachRow((r:any)=>{if(eventId!==null&&r.getCell('A').value===eventId)eventRows.push(r);});expect(eventRows).toHaveLength(shared?1:0);
    if(shared){
    const row=eventRows[0];expect(['A','K','O','P','Q'].map(c=>row.getCell(c).value)).toEqual([eventId,scenario.physicalGross,scenario.physicalCut,null,scenario.physicalCut===null?'PHYSICAL_DEDUCTION_UNKNOWN':scenario.physicalCut===0?'NO_DEDUCTION_RECORDED':'TOTAL_ONLY_NO_BREAKDOWN']);
    }else{
      expect((gc.physicalMachineEvents||[]).filter((e:any)=>e.machine_code===machine)).toHaveLength(0);
    }
    for(const sh of wb.worksheets)sh.eachRow((r:any)=>r.eachCell((cell:any)=>{expect(cell.type).not.toBe(ExcelJS.ValueType.Error);if(cell.type===ExcelJS.ValueType.Formula)expect(cell.result?.error).toBeUndefined();}));
    expect(await readState()).toEqual(state);for(const audit of audits)await barrier.assertPresent(audit);
    completedDates.set(scenario.name,date);
    // Last scenario uses the actual already-approved Browser reports, no new
    // lifecycle or seeded report, no extra production SQL. Distinct dates keep
    // each single-machine oracle independent; the inclusive range mixes both sources.
    if(scenario.name==='automatic'){
      expect([...completedDates.keys()].sort()).toEqual(['automatic','ordinary','shared']);
      const days=[...completedDates.values()].sort();expect(new Set(days).size).toBe(3);
      const mixed=await read(request,'/api/dashboard/summary?from='+days[0]+'&to='+days[2]+'&process_id=1',ah);
      const mp=mixed.machine_performance;
      expect(fields(mp,['machine_count','machine_line_count','gross_machine_hours','physical_deduction_hours','net_machine_hours','total_machine_hours','counted_output','total_ok','total_ng'])).toEqual([3,3,16,1.5,14.5,14.5,260,260,0]);
      const ms=mixed.machine_summary;
      expect(ms.map((x:any)=>x.machine_code).sort()).toEqual(['5','6','E2EGC-N']);
      for(const [code,ok,cut] of [['5',140,null],['6',60,0],['E2EGC-N',60,1]] as const){
        const x=ms.find((row:any)=>row.machine_code===code);
        expect(fields(x,['run_count','counted_output','ok','ng'])).toEqual([1,ok,ok,0]);
        expect(x.saved_line_deduction_hours===null?null:Number(x.saved_line_deduction_hours)).toBe(cut);
      }
      // Maximum output is persisted (not recalculated from displayed hours or
      // worker training). Assert headline vs the disjoint per-machine sources.
      const maximum=ms.reduce((n:number,row:any)=>n+fields(row,['maximum_output'])[0],0);
      expect(maximum).toBeGreaterThan(0);
      expect(fields(mp,['maximum_output'])).toEqual([maximum]);
      expect(mp.efficiency_percent).toBeCloseTo(260/maximum*100,8);
      expect(await readState()).toEqual(state);
      console.log('TASK17_E2E02_GC_MIXED_DASHBOARD_PASS '+JSON.stringify({days,gross:16,cut:1.5,net:14.5,output:260,maximum,runCount:3}));
    }
    console.log('TASK17_E2E02_GC_SQL_XLSX_PASS '+scenario.name+' '+JSON.stringify({approvedIds,eventId,physicalGross:scenario.physicalGross,physicalCut:scenario.physicalCut}));
  }finally{await db.end();await mobileA.close();await mobileB.close();await management.close();await adminContext.close();}
});
