'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),crypto=require('node:crypto');
const hash=file=>{const h=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),buf=Buffer.alloc(1024*1024);try{let n;while((n=fs.readSync(fd,buf,0,buf.length,null))>0)h.update(buf.subarray(0,n));return h.digest('hex');}finally{fs.closeSync(fd);}};
async function run({window,acceptance:a,app,runFresh}){
 const evidence=path.join(a.root,'evidence-'+a.phase);
 try{
  a.assertPath(evidence);assert.equal(app.isPackaged,true);assert.equal(app.isReady(),true);
  const metadata=require('../../package.json');assert.equal(metadata.ktcTask18Package,true);assert.equal(metadata.ktcAcceptanceProfile,true);assert.equal(metadata.ktcDeploymentEnvironment,'acceptance');assert.equal(metadata.ktcTask18Schema,a.schema);
  assert.equal(await window.webContents.executeJavaScript('window.ktcDesktop.isDesktop'),true);
  assert.equal(await window.webContents.executeJavaScript('typeof require'),'undefined');
  const outer=process.env.PORTABLE_EXECUTABLE_FILE||null;assert.equal(Boolean(outer),a.kind==='portable');
  const proof=path.join(a.root,'runtime-identity-'+a.phase+'.json');a.assertPath(proof);
  fs.writeFileSync(proof,JSON.stringify({identity:a.identity.id,kind:a.kind,phase:a.phase,schema:a.schema,version:app.getVersion(),electron:process.versions.electron,runtimeVersions:{electron:process.versions.electron,chrome:process.versions.chrome,node:process.versions.node,sqlite:process.versions.sqlite},source:process.env.GITHUB_SHA||null,run:process.env.GITHUB_RUN_ID||null,method:"packaged-main-process.versions",arch:process.arch,packaged:true,ready:true,pid:process.pid,ppid:process.ppid,exe:process.execPath,exeSha256:hash(process.execPath),portableOuter:outer,portableSha256:outer?hash(outer):null,root:a.root,userData:app.getPath('userData'),database:a.database,exportRoot:a.dirs.exports,api:process.env.KTC_API_URL,profile:metadata.ktcDeploymentEnvironment},null,2),{flag:'wx'});
  if(!a.existing)return await runFresh({window,acceptance:a,app,evidence});
  fs.mkdirSync(evidence);a.assertDatabase();
  const db=new DatabaseSync(a.database,{readOnly:true});
  try{
   const row=db.prepare('SELECT * FROM synthetic_reports WHERE id=18001').get();
   assert.equal(row.output,192);assert.equal(row.revision,2);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_reports').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n,2);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
   const token=a.testToken();const invoke=(method,...args)=>window.webContents.executeJavaScript('window.ktcDesktop['+JSON.stringify(method)+'](...'+JSON.stringify(args)+')',true);
   assert.equal(await invoke('getExportRoot'),a.dirs.exports);
   await window.webContents.executeJavaScript('sessionStorage.setItem("accessToken",'+JSON.stringify(token)+')');
   const result=await invoke('syncProcessExcel',token,'2026-12-14',['MAI']);assert.equal(result.success,true,JSON.stringify(result));
   const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();await book.xlsx.readFile(result.files[0].filePath);const meta=book.getWorksheet('_KTC_SYNC');assert.equal(meta.state,'veryHidden');assert.equal(meta.getCell('A3').value,18001);assert.equal(meta.getCell('B3').value,row.updated_at);assert.equal(JSON.parse(meta.getCell('D3').value).tt_ok,192);
   fs.copyFileSync(result.files[0].filePath,path.join(evidence,'restart-MAI.xlsx'));
   const cfg=JSON.parse(meta.getCell('A1').value), sheet=book.getWorksheet(cfg.sheetName), idCol=cfg.columns.find(c=>c.key==='id').index, okCol=cfg.columns.find(c=>c.key==='ok').index;
   let count=0;sheet.eachRow(r=>{if(r.getCell(idCol).value===18001){count++;assert.equal(r.getCell(okCol).value,192);}});assert.equal(count,1);
   if(a.phase==='upgrade'){
    const copy=path.join(a.dirs.imports,'upgrade.xlsx');fs.copyFileSync(result.files[0].filePath,copy);
    sheet.eachRow(r=>{if(r.getCell(idCol).value===18001)r.getCell(okCol).value=193;});await book.xlsx.writeFile(copy);
    a.selectImport(copy);const preview=await invoke('previewReportImport',token);assert.equal(preview.detected,1);assert.equal(preview.changes[0].id,18001);
    const applied=await invoke('applyReportImport',token,copy);assert.equal(applied.succeeded,1);assert.equal(applied.failed,0);
    const exported=await invoke('syncProcessExcel',token,'2026-12-14',['MAI']);assert.equal(exported.success,true);
    const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(exported.files[0].filePath);const m=wb.getWorksheet('_KTC_SYNC');assert.equal(m.state,'veryHidden');assert.equal(JSON.parse(m.getCell('D3').value).tt_ok,193);assert.equal(m.getCell('A3').value,18001);assert.equal(m.getCell('B3').value,db.prepare('SELECT updated_at FROM synthetic_reports WHERE id=18001').get().updated_at);
    const config=JSON.parse(m.getCell('A1').value),ws=wb.getWorksheet(config.sheetName),idIndex=config.columns.find(c=>c.key==='id').index,okIndex=config.columns.find(c=>c.key==='ok').index;let ids=0;ws.eachRow(r=>{if(r.getCell(idIndex).value===18001){ids++;assert.equal(r.getCell(okIndex).value,193);}});assert.equal(ids,1);
    fs.copyFileSync(exported.files[0].filePath,path.join(evidence,'upgrade-MAI.xlsx'));
   }
   const final=db.prepare('SELECT * FROM synthetic_reports WHERE id=18001').get();assert.equal(final.output,a.phase==='upgrade'?193:192);assert.equal(final.revision,a.phase==='upgrade'?3:2);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n,final.revision);
   db.exec('VACUUM INTO '+"'"+path.join(evidence,'after.sqlite').replace(/'/g,"''")+"'");
   fs.writeFileSync(path.join(evidence,'restart.json'),JSON.stringify({status:'PASS',identity:a.identity.id,kind:a.kind,version:app.getVersion(),electron:process.versions.electron,exe:process.execPath,row:final,count:1,mutations:final.revision,integrity:'ok',schema:a.schema,phase:a.phase,portableOuter:process.env.PORTABLE_EXECUTABLE_FILE||null},null,2));
  }finally{db.close();}
  await a.close();app.exit(0);
 }catch(e){global.__KTC_TASK18_MARK__?.('packaged-runtime-failed',e);console.error(e);await a.close().catch(()=>{});app.exit(1);}
}
module.exports={run};
