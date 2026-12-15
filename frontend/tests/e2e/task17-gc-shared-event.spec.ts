import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { ACCOUNTS, API, currentUiToken, hashPath, loginManagement, loginWorker, phoneContext, route } from './helpers';

// Independent literal oracle. No imports from production accounting/calculation code.
// Test-only shared-machine setup is performed by the guarded disposable harness.
const machine = '5', product = 'E2EGC17';
const workers = [
  { code:'E2E-GC-A', training:100, gross:4, deduction:1, initialOk:60, finalOk:65, participation:4 },
  { code:'E2E-GC-B', training:50, gross:4, deduction:2, initialOk:80, finalOk:80, participation:4 },
];
const physical = { gross:8, deduction:0.5, net:7.5, ok:145, standard:100 };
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
test('TASK17-E2E-01 GC two workers share exactly one physical event through browser lifecycle',async({browser,request})=>{
  test.setTimeout(180000);
  const mobileA=await phoneContext(browser),mobileB=await phoneContext(browser);
  const management=await browser.newContext({viewport:{width:1440,height:900}});
  // Each authenticated account owns its cookie jar and origin storage.
  const adminContext=await browser.newContext({viewport:{width:1440,height:900}});
  try{
    const pages=[await mobileA.newPage(),await mobileB.newPage()],manager=await management.newPage();
    const ids:number[]=[],wh:Headers[]=[],pending:any[]=[];
    let date='';
    for(const [i,w] of workers.entries()){
      const page=pages[i];await loginWorker(page,w.code);await page.goto(route('/worker/process/cat-long'));
      await page.selectOption('#workerWorkDate',{index:1});
      const chosen=await page.locator('#workerWorkDate').inputValue();if(i===0)date=chosen;else expect(chosen).toBe(date);
      await page.locator('input[name=shift][value=A]').check({force:true});
      await page.getByRole('button',{name:'Lồng',exact:true}).click();
      await page.getByRole('button',{name:'Máy',exact:true}).click();
      await choose(page,'#machineNo-0',machine);await choose(page,'#machineProduct-0',product);
      const card=page.locator('.machine-line').first();
      await card.locator('[data-machine-time-part="hours"]').fill(String(w.participation-w.deduction));
      // The legacy line deduction supplies participation gross/net; the separately
      // entered worker-group deduction and physical event are checked independently.
      await card.locator('.machine-worker-deduction-box button').first().click();
      const option=card.locator('.machine-worker-deduction-box input[type=checkbox]').first();
      await expect(option).toBeVisible();await option.check();
      const minutes=card.locator('input.worker-deduction-input[placeholder="Phút"]');
      await expect(minutes).toHaveCount(1);await minutes.fill(String(w.deduction*60));
      await card.locator('.machine-quantity-ok input').fill(String(w.initialOk));
      await page.locator('#gc-worker-total-hours').fill(String(w.gross));
      await page.locator('#gc-worker-deduction-hours').fill(String(w.deduction));
      await page.clock.install();
      const created=await waitMutation(page,'/api/production-temp','POST',()=>page.getByRole('button',{name:'Nộp dữ liệu'}).click());
      expect(created.status(),await created.text()).toBe(201);
      const payload=created.request().postDataJSON();
      expect(numbers(payload,['worker_total_hours','worker_deduction_hours'])).toEqual([w.gross,w.deduction]);
      expect(payload.machine_lines).toHaveLength(1);
      expect(numbers(payload.machine_lines[0],['machine_time_hours','deduction_time_hours','ok_quantity'])).toEqual([w.participation,w.deduction,w.initialOk]);
      const id=Number((await created.json()).id);expect(id).toBeGreaterThan(0);ids.push(id);
      wh.push({Authorization:'Bearer '+await currentUiToken(page)});
      const row=await read(request,'/api/production-temp/'+id,wh[i]);expect(row.status).toBe('pending');
      expect(row.machine_lines).toHaveLength(1);expect(row.machine_lines[0].product_code).toBe(product);
      expect(numbers(row,['training_percent_snapshot'])).toEqual([w.training]);pending.push(row);
    }
    expect(new Set(ids).size).toBe(2);
    expect(new Set(pending.map(r=>Number(r.worker_id))).size).toBe(2);
    expect(new Set(pending.map(r=>extra(r).gc_group_request_id)).size).toBe(2);
    // Use the persisted pending line identity, never positional selection across reports.
    const editPath='/worker/history/'+ids[0]+'/edit',worker=pages[0];
    await worker.goto(route(editPath));await worker.clock.runFor(1000);
    await expect.poll(()=>hashPath(worker)).toBe(editPath);
    const card=worker.locator('.machine-line[data-machine-line-id="'+Number(pending[0].machine_lines[0].id)+'"]');
    await expect(card).toHaveCount(1);const ok=card.locator('.machine-quantity-ok input');
    await expect(ok).toHaveValue('60');await ok.fill('65');await ok.blur();
    const saved=await waitMutation(worker,'/api/production-temp/'+ids[0],'PUT',()=>worker.getByRole('button',{name:'Lưu thay đổi'}).click());
    expect(saved.status(),await saved.text()).toBe(200);expect(saved.request().postDataJSON().expected_updated_at).toBeTruthy();
    const edited=await read(request,'/api/production-temp/'+ids[0],wh[0]);
    expect(numbers(edited.machine_lines[0],['ok_quantity','machine_time_hours','deduction_time_hours'])).toEqual([65,4,1]);
    expect(extra(edited).gc_group_request_id).toBe(extra(pending[0]).gc_group_request_id);
    const sibling=await read(request,'/api/production-temp/'+ids[1],wh[1]);
    expect(numbers(sibling.machine_lines[0],['ok_quantity','machine_time_hours','deduction_time_hours'])).toEqual([80,4,2]);
    pending[0]=edited;pending[1]=sibling;

    await loginManagement(manager,{code:'e2e-gc-manager',password:ACCOUNTS.manager.password},/^\/manager/);
    const mh={Authorization:'Bearer '+await currentUiToken(manager)};
    async function group(i:number,source:'pending'|'approved'){
      const prefix=source==='pending'?'production-temp':'production';
      const g=await read(request,'/api/'+prefix+'/gc-groups/'+pending[i].worker_id+'?request_id='+encodeURIComponent(extra(pending[i]).gc_group_request_id),mh);
      expect(numbers(g,['worker_total_hours','worker_deduction_hours'])).toEqual([workers[i].gross,workers[i].deduction]);
      expect(Number(g.group_version)).toBe(1);return g;
    }
    await group(0,'pending');await group(1,'pending');
    async function openPending(id:number){
      await manager.goto(route('/manager/report/'+id+'?source=pending'));
      const panel=manager.locator('.machine-event-card');
      await expect(panel).toHaveCount(1,{timeout:20000});return panel;
    }
    const events='/api/machine-production-events';
    let panel=await openPending(ids[0]);
    await panel.getByLabel('Physical OK',{exact:true}).fill(String(physical.ok));
    await panel.getByLabel('Machine hours',{exact:true}).fill(String(physical.gross));
    await panel.getByLabel('Khấu trừ vật lý (giờ)',{exact:true}).fill(String(physical.deduction));
    const eventCreated=await waitMutation(manager,events,'POST',()=>panel.getByRole('button',{name:'Tạo event từ dòng này'}).click());
    expect(eventCreated.status(),await eventCreated.text()).toBe(201);
    const createdEvent=(await eventCreated.json()).data;
    expect(createdEvent.exclude_kqd_from_tt_snapshot).toBe(0);
    expect(createdEvent.physical_deduction_hours).not.toBeNull();
    expect(Number(createdEvent.physical_deduction_hours)).toBe(physical.deduction);
    const eventId=Number(createdEvent.id);expect(eventId).toBeGreaterThan(0);
    panel=await openPending(ids[1]);
    await panel.getByLabel('Existing event ID').fill(String(eventId));
    const linked=await waitMutation(manager,events+'/'+eventId+'/link-participants','POST',()=>panel.getByRole('button',{name:'Liên kết event có sẵn'}).click());
    expect(linked.status(),await linked.text()).toBe(200);
    expect(Number((await linked.json()).data.id)).toBe(eventId);
    panel=await openPending(ids[1]);
    const eventApproval=await waitMutation(manager,events+'/'+eventId+'/approve','POST',()=>panel.getByRole('button',{name:'Duyệt event',exact:true}).click());
    expect(eventApproval.status(),await eventApproval.text()).toBe(200);
    const approvedIds:number[]=[];
    for(const id of ids){
      await manager.goto(route('/manager/reports'));await manager.getByRole('button',{name:'Tháng này'}).click();
      const row=manager.getByRole('row').filter({has:manager.getByRole('checkbox',{name:'Chọn báo cáo '+id,exact:true})});
      await expect(row).toBeVisible({timeout:20000});await row.click();
      const detail=manager.getByRole('complementary',{name:'Chi tiết báo cáo #'+id});
      const approving=await waitMutation(manager,'/api/production-temp/approve-selected','POST',()=>detail.getByRole('button',{name:'Duyệt báo cáo',exact:true}).click());
      expect(approving.status(),await approving.text()).toBe(200);
      const result=await approving.json();expect(result.data.approved_ids).toHaveLength(1);approvedIds.push(Number(result.data.approved_ids[0]));
    }
    expect(new Set(approvedIds).size).toBe(2);
    const approvedRows=await Promise.all(approvedIds.map(id=>read(request,'/api/production/'+id,mh)));
    const lineIds=approvedRows.map(r=>Number(r.machine_lines[0].id));expect(new Set(lineIds).size).toBe(2);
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
    async function verify(phase:string,firstHours:number){
      const rows=await Promise.all(approvedIds.map(id=>read(request,'/api/production/'+id,mh)));
      for(const [i,r] of rows.entries()){
        expect(r.status).toBe('approved');expect(Number(r.source_temp_id)).toBe(ids[i]);expect(r.machine_lines).toHaveLength(1);
        expect(numbers(r,['training_percent_snapshot','tt_ok'])).toEqual([workers[i].training,workers[i].finalOk]);
        const line=r.machine_lines[0];
        const restoredChild=phase==='restored'&&i===0;
        if(restoredChild){
          expect(Number(line.id)).toBeGreaterThan(0);
          expect(Number(line.id)).not.toBe(lineIds[0]);
          expect(Number(line.id)).not.toBe(lineIds[1]);
        }else expect(Number(line.id)).toBe(lineIds[i]);
        expect(numbers(line,['machine_event_id','machine_time_hours','deduction_time_hours','standard_output','ok_quantity'])).toEqual([eventId,i===0?firstHours:4,workers[i].deduction,100,workers[i].finalOk]);
        await group(i,'approved');
      }
      const event=await read(request,events+'/'+eventId,mh);
      expect(event.status).toBe('approved');
      expect(event.exclude_kqd_from_tt_snapshot).toBe(0);
      expect(numbers(event,['id','machine_time_hours','physical_deduction_hours','physical_counted_output','standard_output'])).toEqual([eventId,8,0.5,145,100]);
      const participants=event.participants.filter((p:any)=>p.source==='approved');
      expect(participants).toHaveLength(2);
      expect(participants.map((p:any)=>Number(p.report_id)).sort((a:number,b:number)=>a-b)).toEqual([...approvedIds].sort((a,b)=>a-b));
      expect(participants.map((p:any)=>Number(p.machine_line_id)).sort((a:number,b:number)=>a-b)).toEqual(rows.map(r=>Number(r.machine_lines[0].id)).sort((a,b)=>a-b));
      if(phase==='restored')expect(participants.some((p:any)=>Number(p.machine_line_id)===lineIds[0])).toBe(false);
      const list=await read(request,events+'?from='+date+'&to='+date+'&process_id=1&machine_id='+event.machine_id,mh);
      expect(list.map((e:any)=>Number(e.id))).toEqual([eventId]);
      const monthly=await get(request,'/api/production?date_from='+date+'&date_to='+date+'&process_id=1&monthly_worker_summary=1',mh);
      const machineMonth=monthly.gc_machine_monthly_summary.find((r:any)=>r.year_month===date.slice(0,7));
      expect(numbers(machineMonth,['machine_hours','machine_deduction_hours','net_machine_hours'])).toEqual([8,0.5,7.5]);
      for(const [i,w] of workers.entries()){
        const r=monthly.gc_monthly_summary.find((s:any)=>Number(s.worker_id)===Number(rows[i].worker_id));
        expect(r).toBeTruthy();
        const hours=i===0?firstHours:4;
        expect(numbers(r,['worker_hours','worker_deduction_hours','planned_output','actual_output'])).toEqual([hours,w.deduction,(hours-w.deduction)*100*w.training/100,w.finalOk]);
      }
      const dashUrl='/api/dashboard/summary?from='+date+'&to='+date+'&process_id=1';
      const dashResponse=await request.get(API+dashUrl,{headers:ah});
      expect(dashResponse.status(),await dashResponse.text()).toBe(200);
      if(phase!=='approved') expect(dashResponse.headers()['x-ktc-cache']).toBe('MISS');
      const dash=(await dashResponse.json()).data;
      const warm=await request.get(API+dashUrl,{headers:ah});
      expect(warm.status()).toBe(200);
      expect(warm.headers()['x-ktc-cache']).toBe('HIT');
      expect((await warm.json()).data).toEqual(dash);
      expect(numbers(dash.machine_performance,['gross_machine_hours','physical_deduction_hours','net_machine_hours','counted_output'])).toEqual([8,0.5,7.5,145]);
      for(const [i,w] of workers.entries()){
        const r=dash.gc_monthly_summary.find((x:any)=>Number(x.worker_id)===Number(rows[i].worker_id));
        expect(r).toBeTruthy();
        const hours=i===0?firstHours:4;
        expect(numbers(r,['worker_hours','worker_deduction_hours','planned_output','actual_output'])).toEqual([hours,w.deduction,(hours-w.deduction)*100*w.training/100,w.finalOk]);
      }
      const exported=await read(request,'/api/reports/export-excel/company-data?date='+date+'&process_codes=GC&fresh=1',ah);
      const gc=exported.processes.GC;
      expect(gc.physicalMachineEvents.map((e:any)=>Number(e.id))).toEqual([eventId]);
      const reports=gc.reports.filter((r:any)=>approvedIds.includes(Number(r.id)));
      expect(reports).toHaveLength(2);
      expect(reports.reduce((n:number,r:any)=>n+Number(r.machineAccounting.grossHours),0)).toBe(8);
      expect(reports.reduce((n:number,r:any)=>n+Number(r.machineAccounting.deductionHours),0)).toBe(0.5);
      console.log('TASK17_E2E01_ORACLE '+JSON.stringify({phase,eventId,approvedIds,firstHours,physical:[8,.5,7.5,145]}));
      return {rows,event};
    }
    const original=await verify('approved',4);
    const url='/api/production/'+approvedIds[0];
    await manager.goto(route('/manager/report/'+approvedIds[0]+'/edit?source=approved'));
    const input=manager.getByLabel('Giờ tham gia thực tế máy '+machine,{exact:true});
    // The approved editor displays NET participation, while API persists GROSS.
    // Locate the actual labelled field, not a physical-event or group-hours input.
    await expect(input).toHaveCount(1);
    await expect(input).toBeEnabled();
    await expect(input).toHaveValue('3'); // stored gross 4 minus deduction 1
    const minutes=input.locator('xpath=../following-sibling::label[1]/input');
    await expect(minutes).toHaveValue('0');
    await input.fill('2'); // net 2 + unchanged deduction 1 = intended gross 3
    await manager.locator('#approved-change-reason').fill('Synthetic GC participation correction');
    const changed=await waitMutation(manager,url,'PUT',()=>manager.getByRole('button',{name:'Lưu thay đổi'}).click());
    expect(changed.status(),await changed.text()).toBe(200);
    const approvedPatch=changed.request().postDataJSON();
    expect(approvedPatch.expected_updated_at).toBeTruthy();
    expect(approvedPatch.machine_lines).toHaveLength(1);
    expect(numbers(approvedPatch.machine_lines[0],['id','machine_time_hours'])).toEqual([lineIds[0],3]);
    console.log('TASK17_E2E01_APPROVED_NET_GROSS_PASS');
    const version=Number((await changed.json()).version);expect(version).toBeGreaterThan(0);
    const after=await verify('edited',3);
    expect(after.event.updated_at).toBe(original.event.updated_at);
    const race=await Promise.all([2,4].map(hours=>request.put(API+url,{headers:mh,data:{reason:'Synthetic GC version race',expected_updated_at:after.rows[0].updated_at,machine_lines:[{id:lineIds[0],machine_time_hours:hours}]}})));
    expect(race.map(r=>r.status()).sort()).toEqual([200,409]);
    const conflict=race.find(r=>r.status()===409)!;
    expect((await conflict.json()).code).toBe('REPORT_VERSION_CONFLICT');
    console.log('TASK17_E2E01_VERSION_CONFLICT_PASS');
    const winner=await verify('version-race',race[0].status()===200?2:4);
    const restore=await request.post(API+url+'/versions/'+version+'/restore',{headers:mh,data:{expected_updated_at:winner.rows[0].updated_at,reason:'Synthetic GC restore'}});
    expect(restore.status(),await restore.text()).toBe(200);
    const restored=await verify('restored',3);expect(restored.event.updated_at).toBe(original.event.updated_at);
    expect(restored.rows[1].updated_at).toBe(original.rows[1].updated_at);
    console.log('TASK17_E2E01_RESTORE_PASS');
    console.log('TASK17_E2E01_GC_SHARED_EVENT_BROWSER_PASS');
  }finally{await mobileA.close();await mobileB.close();await management.close();await adminContext.close();}
});
