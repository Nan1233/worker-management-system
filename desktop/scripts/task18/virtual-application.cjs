'use strict';
// Actual source Electron main/preload and renderer, synthetic API. No installer.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ExcelJS=require('exceljs'),{DatabaseSync}=require('node:sqlite');
async function run({window,acceptance:a,app}){
 const evidence=path.resolve(process.cwd(),'task18-runtime-evidence');let db;
 try{
  fs.mkdirSync(evidence);a.assertDatabase();
  assert.equal(await window.webContents.executeJavaScript('window.ktcDesktop.isDesktop'),true);
  assert.equal(await window.webContents.executeJavaScript('typeof require'),'undefined');
  const invoke=(method,...args)=>window.webContents.executeJavaScript('window.ktcDesktop['+JSON.stringify(method)+'](...'+JSON.stringify(args)+')',true);
  const token=a.testToken(),date='2026-12-14';
  await window.webContents.executeJavaScript('sessionStorage.setItem("accessToken",'+JSON.stringify(token)+')');
  assert.equal(await invoke('getExportRoot'),a.dirs.exports);
  const api=window.webContents.getURL().replace(/\/$/,'')+'/api';
  const exportOne=async()=>{const result=await invoke('syncProcessExcel',token,date,['MAI']);assert.equal(result.success,true,JSON.stringify(result));assert.equal(result.files.length,1);return result.files[0].filePath;};
  const read=async file=>{a.assertPath(file);const book=new ExcelJS.Workbook();await book.xlsx.readFile(file);const meta=book.getWorksheet('_KTC_SYNC'),cfg=JSON.parse(meta.getCell('A1').value),sheet=book.getWorksheet(cfg.sheetName);assert.equal(meta.state,'veryHidden');const id=cfg.columns.find(x=>x.key==='id').index,ok=cfg.columns.find(x=>x.key==='ok').index;let rows=[];sheet.eachRow(row=>{if(row.getCell(id).value===18001)rows.push(row.number);});assert.equal(rows.length,1);return {book,meta,sheet,row:rows[0],ok};};
  const initial=await exportOne(),first=await read(initial);assert.equal(first.meta.getCell('B3').value,'2026-12-14T02:00:00.000Z');assert.equal(first.sheet.getCell(first.row,first.ok).value,190);
  const stale=path.join(a.dirs.imports,'stale.xlsx');fs.copyFileSync(initial,stale);
  const note=[{id:18001,expected_updated_at:first.meta.getCell('B3').value,patch:{note:'virtual IPC preservation'}}];
  const res=await a.request(api+'/production/excel-sync',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({changes:note})});assert.equal(res.status,200);
  const next=await exportOne(),fresh=await read(next);assert.equal(fresh.meta.getCell('B3').value,'2026-12-14T02:00:01.000Z');assert.equal(JSON.parse(fresh.meta.getCell('D3').value).note,'virtual IPC preservation');
  const imp=path.join(a.dirs.imports,'zero.xlsx');fs.copyFileSync(next,imp);const zero=await read(imp);zero.sheet.getCell(zero.row,zero.ok).value=0;await zero.book.xlsx.writeFile(imp);
  a.selectImport(imp);const preview=await invoke('previewReportImport',token);assert.equal(preview.detected,1);assert.deepEqual(preview.changes[0].patch,{tt_ok:0});
  const applied=await invoke('applyReportImport',token,imp);assert.equal(applied.succeeded,1);assert.equal(applied.failed,0);
  const old=await read(stale);old.sheet.getCell(old.row,old.ok).value=195;await old.book.xlsx.writeFile(stale);a.selectImport(stale);assert.equal((await invoke('previewReportImport',token)).detected,1);const rejected=await invoke('applyReportImport',token,stale);assert.equal(rejected.failed,1);assert.equal(rejected.results[0].code,'STALE_VERSION');
  const final=await exportOne(),last=await read(final);assert.equal(last.sheet.getCell(last.row,last.ok).value,0);assert.equal(last.meta.getCell('B3').value,'2026-12-14T02:00:02.000Z');assert.equal(JSON.parse(last.meta.getCell('D3').value).note,'virtual IPC preservation');
  db=new DatabaseSync(a.database,{readOnly:true});const row=db.prepare('SELECT * FROM synthetic_reports').get();assert.equal(row.id,18001);assert.equal(row.output,0);assert.equal(row.revision,2);assert.equal(row.note,'virtual IPC preservation');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_reports').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n,2);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  const report={status:'PASS',scope:'ACTUAL_APPLICATION_RUNTIME',electron:process.versions.electron,checks:[{name:'source Electron IPC zero import after API note-only mutation and stale rejection',status:'PASS'}],revision:row.revision,reportCount:1,mutations:2,workbook_sha256:crypto.createHash('sha256').update(fs.readFileSync(final)).digest('hex'),limitations:'synthetic renderer page and token injection; no real login UI, native file chooser, installer or restart'};
  fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify(report));db.close();db=null;await a.close();app.exit(0);
 }catch(error){console.error('TASK18_VIRTUAL_APPLICATION_FAIL',error);if(db)db.close();await a.close().catch(()=>{});app.exit(1);}
}
module.exports={run};
