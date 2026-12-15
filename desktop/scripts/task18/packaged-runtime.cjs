'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
async function run({window,acceptance:a,app,runFresh}){
 const evidence=path.join(a.root,'evidence-'+a.phase);
 try{
  a.assertPath(evidence);assert.equal(app.isPackaged,true);assert.equal(require('../../package.json').ktcTask18Package,true);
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
    const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(exported.files[0].filePath);const m=wb.getWorksheet('_KTC_SYNC');assert.equal(JSON.parse(m.getCell('D3').value).tt_ok,193);assert.equal(m.getCell('A3').value,18001);fs.copyFileSync(exported.files[0].filePath,path.join(evidence,'upgrade-MAI.xlsx'));
   }
   const final=db.prepare('SELECT * FROM synthetic_reports WHERE id=18001').get();assert.equal(final.output,a.phase==='upgrade'?193:192);assert.equal(final.revision,a.phase==='upgrade'?3:2);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n,final.revision);
   db.exec('VACUUM INTO '+"'"+path.join(evidence,'after.sqlite').replace(/'/g,"''")+"'");
   fs.writeFileSync(path.join(evidence,'restart.json'),JSON.stringify({status:'PASS',identity:a.identity.id,kind:a.kind,version:app.getVersion(),electron:process.versions.electron,exe:process.execPath,row:final,count:1,mutations:final.revision,integrity:'ok',schema:a.schema,phase:a.phase,portableOuter:process.env.PORTABLE_EXECUTABLE_FILE||null},null,2));
  }finally{db.close();}
  await a.close();app.exit(0);
 }catch(e){console.error(e);await a.close().catch(()=>{});app.exit(1);}
}
module.exports={run};
