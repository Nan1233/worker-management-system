'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ExcelJS=require('exceljs'),{DatabaseSync}=require('node:sqlite');
async function run({window,acceptance:a,app}){
 let db;
 const debuggerApi=window.webContents.debugger;
 const js=async expression=>{new (require('node:vm').Script)(expression);const r=await debuggerApi.sendCommand('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
 const wait=async(code)=>{for(let i=0;i<200;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,150));}throw Error('UI timeout: '+code);};
 const click=async(selector)=>{await wait('!!document.querySelector('+JSON.stringify(selector)+')');await js('document.querySelector('+JSON.stringify(selector)+').click()');};
 const button=async(text)=>{const expr='[...document.querySelectorAll("button")].find(b=>b.textContent.includes('+JSON.stringify(text)+')&&!b.disabled)';await wait('!!('+expr+')');await js('('+expr+').click()');};
 const fill=async(selector,value)=>{await wait('!!document.querySelector('+JSON.stringify(selector)+')');await js('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,'+JSON.stringify(value)+');e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));})()');};
 const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);
 try{
  debuggerApi.attach('1.3');
  assert.equal(app.isPackaged,false);a.assertDatabase();assert.equal(await js('window.ktcDesktop.isDesktop'),true);
  await fill('[data-testid="login-username"]','18001');await button('Tiếp tục');await click('[data-testid="login-role-management"]');await fill('[data-testid="login-password"]','task18-synthetic-only');await click('[data-testid="login-submit"]');
  await wait('location.hash.startsWith("#/admin")');console.log('TASK18_UI_LOGIN_PASS');await button('Đã duyệt');await wait('location.hash.includes("/admin/approved")');
  await fill('.pending-date-filter input','2026-12-14');await wait('!!document.querySelector('+JSON.stringify('[data-report-id="18001"]')+')');
  await button('Xuất Excel theo công đoạn');await wait('document.querySelector(".ktc-desktop-excel-actions [role=status]")?.textContent.includes("Đã")');console.log('TASK18_UI_EXPORT_PASS');
  const locate=async()=>{for(const f of files(a.dirs.exports).filter(f=>f.endsWith('.xlsx'))){const w=new ExcelJS.Workbook();await w.xlsx.readFile(f);const m=w.getWorksheet('_KTC_SYNC');if(m&&JSON.parse(m.getCell('A1').value).processCode==='MAI')return {f,w,m};}throw Error('MAI export missing');};
  const initial=await locate();assert.equal(initial.m.getCell('A3').value,18001);
  const edit=async(name,value)=>{const f=path.join(a.dirs.imports,name);fs.copyFileSync(initial.f,f);const w=new ExcelJS.Workbook();await w.xlsx.readFile(f);const m=w.getWorksheet('_KTC_SYNC'),c=JSON.parse(m.getCell('A1').value),s=w.getWorksheet(c.sheetName),id=c.columns.find(x=>x.key==='id').index,ok=c.columns.find(x=>x.key==='ok').index;s.eachRow(r=>{if(r.getCell(id).value===18001)r.getCell(ok).value=value;});await w.xlsx.writeFile(f);return f;};
  const valid=await edit('valid.xlsx',191),stale=await edit('stale.xlsx',195);
  a.selectImport(valid);await button('Nhập từ Excel');await button('Xác nhận import');await wait('document.body.innerText.includes("Import thành công 1 báo cáo")');console.log('TASK18_UI_IMPORT_PASS');
  a.selectImport(stale);await button('Nhập từ Excel');await button('Xác nhận import');await wait('document.body.innerText.includes("Import một phần: 0 thành công, 1 lỗi")');console.log('TASK18_UI_STALE_PASS');
  await button('Xuất Excel theo công đoạn');await wait('document.querySelector(".ktc-desktop-excel-actions [role=status]")?.textContent.includes("Đã")');
  const final=await locate();assert.equal(JSON.parse(final.m.getCell('D3').value).tt_ok,191);
  db=new DatabaseSync(a.database,{readOnly:true});const row=db.prepare('SELECT * FROM synthetic_reports').get();assert.equal(row.id,18001);assert.equal(row.output,191);assert.equal(row.revision,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n,1);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();db=null;
  debuggerApi.detach();await a.close();console.log('TASK18_REAL_UI_CHILD_PASS');app.exit(0);
 }catch(e){console.error(e);if(debuggerApi.isAttached())debuggerApi.detach();if(db)db.close();await a.close().catch(()=>{});app.exit(1);}
}
module.exports={run};
