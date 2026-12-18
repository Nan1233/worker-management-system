'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const {chromium}=require('@playwright/test');
const ExcelJS=require('exceljs');
const root=path.resolve(__dirname,'../..');
process.env.NODE_PATH=path.join(root,'backend/node_modules');
Module._initPaths();
const {buildWorkerSplit}=require('../../desktop/electron/excelExportContractPatch.v6.cjs');
const defectCodes = { GC: 'CAT01', MAI: 'MAI_NG_01', DO: 'DO_NG_01', CAN: 'CAN01', EP: 'EP01', XLBV: 'XLBV01', K1: null, K2: null, SX3: null, CVK: null };
function payload(code) {
  return { yearMonth: '2026-11', dataSource: 'tidb.production_reports.approved',
    partialProcessData: true, selectedProcessCodes: [code],
    processes: { [code]: { reports: [{
      id: 101, work_date: '2026-11-10', created_at: '2026-11-10T10:30:00',
      worker_code: '49-001', full_name: 'Test employee', shift: 'A',
      machine_no: 'TEST-01', product_code: 'P01', status: 'approved',
      dataSource: 'production_reports', isApprovedDatabaseRecord: true,
      calculationSnapshot: { trainingFactor: 1, standard: 500, workingTime: 12,
        actualTime: 10, deductionTime: 2, ok: 99, allNg: 1, countedNg: 1,
        enteredOutput: 100, adjustedOutput: 100, outputPerHour: 10,
        achievement: 0.2, ngRate: 0.01 },
      defects: defectCodes[code] ? [{ defect_type_code: defectCodes[code], defect_type_name: defectCodes[code], defect_quantity: 1 }] : [],
      work_type: code === 'CVK' ? 'TAIPP' : undefined,
      submitted_at: '2026-11-10T10:30:00',
      standard_output: 500, training_percent_snapshot: 100,
      extra_data: code === 'K1' ? { press_date: '2026-11-09', press_box_shift: 'BOX-A', deduction_work: 0, late_early_hours: 0, xlbv_deduction_worker: 0 } : {},
      deductions: []
    }] } } };
}
async function read(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook;
}
function compare(a, b) {
  assert.deepEqual(a.worksheets.map(s => [s.name,s.state]), b.worksheets.map(s => [s.name,s.state]));
  for (const left of a.worksheets) {
    const right = b.getWorksheet(left.name);
    assert.equal(left.rowCount, right.rowCount, left.name);
    assert.equal(left.columnCount, right.columnCount, left.name);
    for (let c = 1; c <= left.columnCount; c++) {
      assert.equal(!!left.getColumn(c).hidden, !!right.getColumn(c).hidden);
      assert.equal(left.getColumn(c).width, right.getColumn(c).width);
    }
    for (let r = 1; r <= left.rowCount; r++) {
      for (let c = 1; c <= left.columnCount; c++) {
        const x = left.getCell(r,c), y = right.getCell(r,c);
        if (left.name === '_KTC_SYNC' && x.address === 'A1') {
          const { generatedAt: tx, ...mx } = JSON.parse(String(x.value));
          const { generatedAt: ty, ...my } = JSON.parse(String(y.value));
          for (const timestamp of [tx, ty]) {
            assert.equal(typeof timestamp, 'string');
            assert.equal(new Date(timestamp).toISOString(), timestamp);
            assert.ok(Math.abs(Date.now() - Date.parse(timestamp)) < 60000);
          }
          assert.deepEqual(mx, my, left.name + '!' + x.address);
        } else {
          assert.deepEqual(x.value, y.value, left.name + '!' + x.address);
        }
        assert.equal(x.numFmt, y.numFmt, left.name + '!' + x.address);
      }
    }
  }
}

(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:4173/browser-v6-ci.html');
 for(const code of Object.keys(defectCodes)){
  const data=payload(code);
  const name=['SX3','CVK'].includes(code)?'Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx':code==='K1'?'03_MAU_KIEM_1.xlsx':code==='K2'?'04_MAU_KIEM_2.xlsx':'Workbook1.xlsx';
  const bytes=Array.from(fs.readFileSync(path.join(root,'backend/templates',name)));
  const desktop=await buildWorkerSplit({appPath:path.join(root,'desktop'),date:'2026-11-01',payload:data});
  const actual=await page.evaluate(async ({data,name,bytes})=>Array.from(new Uint8Array((await window.runV6(data,{[name]:Uint8Array.from(bytes).buffer})).bytes)),{data,name,bytes});
  compare(await read(desktop.processes[0].buffer),await read(Buffer.from(actual)));
  console.log(code+' browser worker parity PASS');
 }

 const code='SX3', name='Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx';
 const bytes=Array.from(fs.readFileSync(path.join(root,'backend/templates',name)));
 const data=payload(code), base=data.processes.SX3.reports[0];
 data.processes.SX3.reports=[null,0,500].map((standard,i)=>({...base,id:201+i,standard_output:standard,training_percent_snapshot:0,training_percent:100,total_time:12,actual_time:10,submitted_at:'2026-11-10T18:30:45Z'}));
 const desktop=(await buildWorkerSplit({appPath:path.join(root,'desktop'),date:'2026-11-01',payload:data})).processes[0];
 const result=await page.evaluate(async ({data,name,bytes})=>{
   const run=async()=>{const start=performance.now();const out=await window.runV6(data,{[name]:Uint8Array.from(bytes).buffer});return {bytes:Array.from(new Uint8Array(out.bytes)),ms:performance.now()-start};};
   return Promise.all([run(),run()]);
 },{data,name,bytes});
 for(const item of result){
   const workbook=await read(Buffer.from(item.bytes));
   compare(await read(desktop.buffer),workbook);
   const sheet=workbook.getWorksheet(desktop.templateSheet),cols=desktop.columnContract.cols;
   for(const [i,expected] of [null,0,6000].entries()){
     let row;sheet.eachRow(r=>{if(r.getCell(cols.id).value===201+i)row=r;});
     assert.ok(row);assert.equal(row.getCell(cols.training).value,0);
     assert.equal(row.getCell(cols.submittedAt).value.toISOString(),'2026-11-11T01:30:45.000Z');
     const value=row.getCell(cols.standard).value;
     assert.equal(value&&typeof value==='object'?value.result:value,expected);
   }
 }
 console.log('C08 historical NULL/0 overnight concurrent parity PASS; observed milliseconds (no acceptance threshold):',result.map(x=>x.ms));
 const cancellation=await page.evaluate(async ({data,name,bytes})=>{
   const controller=new AbortController();
   const pending=window.runV6(data,{[name]:Uint8Array.from(bytes).buffer},controller.signal);
   controller.abort();
   try{await pending;return false;}catch(e){return e.message==='Excel export cancelled';}
 },{data,name,bytes});
 assert.equal(cancellation,true);
 console.log('C08 active cancellation PASS');

 const empty=payload('GC');empty.processes.GC.reports=[];
 const emptyName='Workbook1.xlsx';
 const emptyBytes=Array.from(fs.readFileSync(path.join(root,'backend/templates',emptyName)));
 const expectedEmpty=await buildWorkerSplit({appPath:path.join(root,'desktop'),date:'2026-11-01',payload:empty});
 const actualEmpty=await page.evaluate(async ({data,name,bytes})=>Array.from(new Uint8Array((await window.runV6(data,{[name]:Uint8Array.from(bytes).buffer})).bytes)),{data:empty,name:emptyName,bytes:emptyBytes});
 compare(await read(expectedEmpty.processes[0].buffer),await read(Buffer.from(actualEmpty)));
 console.log('C08 empty month parity PASS');

 const lifecycle=await page.evaluate(async ({data,name,bytes})=>{
   const Original=window.Worker;let created=0,terminated=0;
   window.Worker=class extends Original{constructor(...args){super(...args);created++;}terminate(){terminated++;return super.terminate();}};
   try{
     const run=(signal)=>window.runV6(data,{[name]:Uint8Array.from(bytes).buffer},signal);
     await run();
     const c=new AbortController();const p=run(c.signal);c.abort();await p.catch(()=>{});
     const pre=new AbortController();pre.abort();await run(pre.signal).catch(()=>{});
     return {created,terminated};
   }finally{window.Worker=Original;}
 },{data,name,bytes});
 assert.deepEqual(lifecycle,{created:2,terminated:2});
 console.log('C08 worker termination and pre-abort PASS');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
