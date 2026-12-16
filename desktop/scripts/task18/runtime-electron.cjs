'use strict';
// Runs within real Electron main process, invokes context-isolated preload
// from the renderer via executeJavaScript; no ipcMain/handler replacement.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ExcelJS=require('exceljs');
const {DatabaseSync}=require('node:sqlite');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
async function run({window,acceptance:a,app}){
 if(process.env.KTC_TASK18_REAL_UI==='1'){assert.equal(app.isPackaged,false);return require('./virtual-real-ui.cjs').run({window,acceptance:a,app});}
 if(process.env.KTC_TASK18_VIRTUAL_APPLICATION==='1'){
  assert.equal(app.isPackaged,false);assert.equal(a.persistent,false);assert.equal(a.runtimeTest,true);
  return require('./virtual-application.cjs').run({window,acceptance:a,app});
 }
 if(process.env.KTC_TASK18_SOURCE_RESTART){assert.equal(app.isPackaged,false);assert.equal(a.kind,'source');return require('./virtual-restart.cjs').run({window,acceptance:a,app});}
 if(a.persistent)return require('./packaged-runtime.cjs').run({window,acceptance:a,app,runFresh:runFresh});
 return runFresh({window,acceptance:a,app});
}
async function runFresh({window,acceptance:a,app,evidence=path.resolve(process.cwd(),'task18-runtime-evidence')}){
 const checks=[];
 let db;let stage='bootstrap';
 const mark=(name,detail)=>{checks.push({name,status:'PASS',detail});console.log('TASK18_RUNTIME_PASS '+name);};
 try{
  fs.mkdirSync(evidence,{recursive:false});a.assertDatabase();
  db=new DatabaseSync(a.database,{readOnly:true});
  const state=()=>({...db.prepare('SELECT * FROM synthetic_reports WHERE id=18001').get(),mutations:db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n});
  const expectState=(output,revision)=>{const s=state();assert.equal(s.output,output);assert.equal(s.revision,revision);assert.equal(s.mutations,revision);return s;};
  const token=a.testToken(),date='2026-12-14',month='2026-12';
  const invoke=(method,...args)=>window.webContents.executeJavaScript('window.ktcDesktop['+JSON.stringify(method)+'](...'+JSON.stringify(args)+')',true);
  // Use the actual preload bridge, not main-process IPC shortcuts.
  assert.equal(await window.webContents.executeJavaScript('window.ktcDesktop.isDesktop'),true);
  assert.equal(await window.webContents.executeJavaScript('typeof require'),'undefined');
  assert.equal(await invoke('getExportRoot'),a.dirs.exports);
  await window.webContents.executeJavaScript('sessionStorage.setItem("accessToken",'+JSON.stringify(token)+')');
  const read=async file=>{
   a.assertPath(file);const book=new ExcelJS.Workbook();await book.xlsx.readFile(file);
   const meta=book.getWorksheet('_KTC_SYNC');assert.ok(meta);assert.equal(meta.state,'veryHidden');
   const cfg=JSON.parse(meta.getCell('A1').value);assert.equal(cfg.processCode,'MAI');assert.equal(cfg.yearMonth,month);
   const sheet=book.getWorksheet(cfg.sheetName);assert.ok(sheet);
   const id=cfg.columns.find(c=>c.key==='id').index,ok=cfg.columns.find(c=>c.key==='ok').index;
   const ids=[];sheet.eachRow(row=>{if(row.getCell(id).value===18001)ids.push(row.number);});
   assert.equal(ids.length,1);assert.equal(meta.getCell('A3').value,18001);
   return {book,sheet,row:ids[0],ok,version:meta.getCell('B3').value,original:JSON.parse(meta.getCell('D3').value)};
  };
  const checkFile=async(file,output,version)=>{
   const v=await read(file);assert.equal(v.sheet.getCell(v.row,v.ok).value,output);assert.equal(v.version,version);assert.equal(v.original.tt_ok,output);return {id:18001,output,version,sha256:hash(file)};
  };
  const edit=async(file,value)=>{const v=await read(file);v.sheet.getCell(v.row,v.ok).value=value;await v.book.xlsx.writeFile(file);};
  const copy=(src,name)=>{const f=path.join(a.dirs.imports,name);a.assertPath(f);fs.copyFileSync(src,f);return f;};
  if(a.persistent){assert.equal(app.isPackaged,true);assert.equal(require('../../package.json').ktcDeploymentEnvironment,'acceptance');assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_reports').get().n,1);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.exec('VACUUM INTO '+"'"+path.join(evidence,'before.sqlite').replace(/'/g,"''")+"'");}
  const before=expectState(190,0);mark('isolated-profile-and-db',before);
  stage='export';
  const exported=await invoke('syncProcessExcel',token,date,['MAI']);assert.equal(exported.success,true,JSON.stringify(exported));assert.equal(exported.files.length,1);
  const file=exported.files[0].filePath;mark('export-ipc',await checkFile(file,190,before.updated_at));
  fs.copyFileSync(file,path.join(evidence,'initial-MAI.xlsx'));
  const stale=copy(file,'stale.xlsx');
  stage='monthly-sync';
  await edit(file,191);
  const preview=await invoke('previewExcelDbSync',token,month);assert.equal(preview.detected,1,JSON.stringify(preview));assert.equal(preview.changes[0].id,18001);assert.equal(preview.changes[0].patch.tt_ok,191);expectState(190,0);
  const sync=await invoke('applyExcelDbSync',token,month);assert.equal(sync.succeeded,1,JSON.stringify(sync));assert.equal(sync.failed,0);
  const afterSync=expectState(191,1);
  mark('monthly-preview-apply',afterSync);
  await assert.rejects(invoke('applyExcelDbSync',token,month));expectState(191,1);
  const noChange=await invoke('previewExcelDbSync',token,month);assert.equal(noChange.detected,0,JSON.stringify(noChange));
  mark('monthly-no-duplicate',expectState(191,1));
  const refreshed=await invoke('syncProcessExcel',token,date,['MAI']);assert.equal(refreshed.success,true,JSON.stringify(refreshed));
  const current=refreshed.files[0].filePath;mark('re-export-version',await checkFile(current,191,afterSync.updated_at));
  stage='import';
  const imp=copy(current,'import.xlsx');await edit(imp,192);
  await assert.rejects(invoke('applyReportImport',token,imp));
  a.selectImport(imp);const ip=await invoke('previewReportImport',token);assert.equal(ip.detected,1,JSON.stringify(ip));assert.equal(ip.changes[0].id,18001);expectState(191,1);
  const applied=await invoke('applyReportImport',token,imp);assert.equal(applied.succeeded,1,JSON.stringify(applied));assert.equal(applied.failed,0);
  const afterImport=expectState(192,2);mark('import-preview-apply',afterImport);
  a.selectImport(imp);await invoke('previewReportImport',token);await assert.rejects(invoke('applyReportImport',token,imp));mark('import-replay-blocked',expectState(192,2));
  stage='preview-expiry';
  const latest=await invoke('syncProcessExcel',token,date,['MAI']);assert.equal(latest.success,true,JSON.stringify(latest));
  const latestFile=latest.files[0].filePath;mark('final-workbook',await checkFile(latestFile,192,afterImport.updated_at));
  fs.copyFileSync(latestFile,path.join(evidence,'final-MAI.xlsx'));
  const expired=copy(latestFile,'expired.xlsx');await edit(expired,193);a.selectImport(expired);assert.equal((await invoke('previewReportImport',token)).detected,1);
  a.advancePreviewClock();await assert.rejects(invoke('applyReportImport',token,expired),/hết hạn/i);mark('expired-preview-blocked',expectState(192,2));
  stage='changed-file';
  const changed=copy(latestFile,'changed.xlsx');await edit(changed,193);a.selectImport(changed);await invoke('previewReportImport',token);await edit(changed,194);
  await assert.rejects(invoke('applyReportImport',token,changed));mark('changed-file-blocked',expectState(192,2));
  stage='stale-version';
  await edit(stale,195);a.selectImport(stale);assert.equal((await invoke('previewReportImport',token)).detected,1);
  const rejected=await invoke('applyReportImport',token,stale);assert.equal(rejected.failed,1,JSON.stringify(rejected));assert.equal(rejected.succeeded,0);assert.equal(rejected.results[0].code,'STALE_VERSION');mark('stale-version-blocked',expectState(192,2));
  stage='expired-api-session';
  a.expireToken();const denied=await invoke('syncProcessExcel',token,date,['MAI']);assert.equal(denied.success,false,JSON.stringify(denied));mark('expired-api-session-blocked',expectState(192,2));
  stage='evidence';
  if(a.persistent){assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_reports').get().n,1);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');assert.equal(db.prepare('SELECT COUNT(*)-COUNT(DISTINCT id) AS n FROM synthetic_reports').get().n,0);db.exec('VACUUM INTO '+"'"+path.join(evidence,'after.sqlite').replace(/'/g,"''")+"'");}
  fs.writeFileSync(path.join(evidence,'database-audit.json'),JSON.stringify({before,after:state(),mutations:db.prepare('SELECT * FROM synthetic_mutations ORDER BY seq').all()},null,2));
  fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify({status:'PASS',scope:a.persistent?'Packaged Electron runtime, synthetic API/SQLite; no Office claim':'Electron source runtime, synthetic API/SQLite; no Office claim',checks},null,2));
  db.close();db=null;await a.close();app.exit(0);
 }catch(error){
  console.error('TASK18_RUNTIME_FAIL '+stage,error);
  try{fs.mkdirSync(evidence,{recursive:true});fs.writeFileSync(path.join(evidence,'results.json'),JSON.stringify({status:'FAIL',stage,error:String(error.stack||error),checks},null,2));if(db)fs.writeFileSync(path.join(evidence,'database-failure.json'),JSON.stringify(db.prepare('SELECT * FROM synthetic_reports').all()));}catch{}
  if(db)db.close();await a.close().catch(()=>{});app.exit(1);
 }
}
module.exports={run};
