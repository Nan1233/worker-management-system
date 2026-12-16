'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),ExcelJS=require('exceljs'),{DatabaseSync}=require('node:sqlite');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
async function run({window,acceptance:a,app}){
 let db;
 try{
  assert.equal(app.isPackaged,false);assert.equal(a.kind,'source');a.assertDatabase();
  const invoke=(m,...args)=>window.webContents.executeJavaScript('window.ktcDesktop['+JSON.stringify(m)+'](...'+JSON.stringify(args)+')',true);
  const token=a.testToken();await window.webContents.executeJavaScript('sessionStorage.setItem("accessToken",'+JSON.stringify(token)+')');
  const exportOne=async()=>{const r=await invoke('syncProcessExcel',token,'2026-12-14',['MAI']);assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.files.length,1);return r.files[0].filePath;};
  const proof=path.join(a.root,'source-restart-initial.json');
  const audit=async file=>{a.assertPath(file);const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(file);const m=wb.getWorksheet('_KTC_SYNC');assert.equal(m.state,'veryHidden');assert.equal(m.getCell('A3').value,18001);assert.equal(m.getCell('B3').value,'2026-12-14T02:00:01.000Z');assert.equal(JSON.parse(m.getCell('D3').value).tt_ok,191);const c=JSON.parse(m.getCell('A1').value),ws=wb.getWorksheet(c.sheetName),id=c.columns.find(x=>x.key==='id').index,ok=c.columns.find(x=>x.key==='ok').index;let n=0;ws.eachRow(r=>{if(r.getCell(id).value===18001){n++;assert.equal(r.getCell(ok).value,191);}});assert.equal(n,1);};
  if(a.phase==='initial'){
   const url=window.webContents.getURL().replace(/\/$/,'')+'/api/production/excel-sync';
   const res=await a.request(url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({changes:[{id:18001,expected_updated_at:'2026-12-14T02:00:00.000Z',patch:{tt_ok:191,note:'restart witness'}}]})});assert.equal(res.status,200);
   const file=await exportOne();await audit(file);fs.writeFileSync(proof,JSON.stringify({pid:process.pid,identity:a.identity.id,file,sha256:hash(file)}),{flag:'wx'});
  }else{
   const old=JSON.parse(fs.readFileSync(proof));assert.notEqual(old.pid,process.pid);assert.equal(old.identity,a.identity.id);a.assertPath(old.file);assert.equal(hash(old.file),old.sha256);await audit(old.file);await audit(await exportOne());
  }
  db=new DatabaseSync(a.database,{readOnly:true});const row=db.prepare('SELECT * FROM synthetic_reports').get();assert.equal(row.id,18001);assert.equal(row.output,191);assert.equal(row.note,'restart witness');assert.equal(row.revision,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_reports').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n,1);assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();db=null;
  await a.close();console.log(JSON.stringify({status:'PASS',scope:'ACTUAL_SOURCE_RESTART',phase:a.phase,pid:process.pid,identity:a.identity.id,revision:1,reportCount:1,mutations:1}));app.exit(0);
 }catch(e){console.error(e);if(db)db.close();await a.close().catch(()=>{});app.exit(1);}
}
module.exports={run};
