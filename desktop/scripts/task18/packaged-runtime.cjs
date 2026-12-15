'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
async function run({window,acceptance:a,app,runFresh}){
 const evidence=path.join(a.root,'evidence-'+(a.existing?'restart':'initial'));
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
   fs.writeFileSync(path.join(evidence,'restart.json'),JSON.stringify({status:'PASS',identity:a.identity.id,kind:a.kind,version:app.getVersion(),electron:process.versions.electron,exe:process.execPath,row,count:1,mutations:2,integrity:'ok'},null,2));
  }finally{db.close();}
  await a.close();app.exit(0);
 }catch(e){console.error(e);await a.close().catch(()=>{});app.exit(1);}
}
module.exports={run};
