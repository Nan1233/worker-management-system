'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const ExcelJS=require('exceljs');
const {readVerifiedBackup,restoreWorkbookCopy}=require('../electron/verifiedWorkbookBackup.cjs');
async function fixture(fn) {
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-restore-'));
 try {
  const backup=path.join(dir,'backup.xlsx'),target=path.join(dir,'restored.xlsx');
  const w=new ExcelJS.Workbook(),s=w.addWorksheet('Production');
  s.getCell('A1').value=40;s.getCell('B1').value={formula:'A1*2',result:80};s.getCell('B1').numFmt='0.00';s.getCell('B1').font={bold:true};
  s.mergeCells('A3:B3');w.addWorksheet('_KTC_SYNC').state='veryHidden';
  await w.xlsx.writeFile(backup);
  await fn(backup,target);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
test('restore actual XLSX preserves bytes, formulas, formatting and hidden metadata',()=>fixture(async(b,t)=>{
 await restoreWorkbookCopy(b,t);
 assert.deepEqual(await fs.readFile(t),await fs.readFile(b));
 const w=new ExcelJS.Workbook();await w.xlsx.readFile(t);
 const s=w.getWorksheet('Production');
 assert.equal(s.getCell('A1').value,40);assert.deepEqual(s.getCell('B1').value,{formula:'A1*2',result:80});
 assert.equal(s.getCell('B1').numFmt,'0.00');assert.equal(s.getCell('B1').font.bold,true);assert.equal(s.getCell('B3').isMerged,true);
 assert.equal(w.getWorksheet('_KTC_SYNC').state,'veryHidden');
}));
test('corrupt backup is rejected without touching existing workbook',()=>fixture(async(b,t)=>{
 await fs.copyFile(b,t);const old=await fs.readFile(t);await fs.writeFile(b,'broken');
 await assert.rejects(readVerifiedBackup(b));await assert.rejects(restoreWorkbookCopy(b,t));assert.deepEqual(await fs.readFile(t),old);
}));
test('existing target and simulated locked target never overwrite data',()=>fixture(async(b,t)=>{
 await fs.copyFile(b,t);const old=await fs.readFile(t);
 await assert.rejects(restoreWorkbookCopy(b,t),{code:'EEXIST'});
 await assert.rejects(restoreWorkbookCopy(b,t,{...fs,open:async()=>{throw Object.assign(Error('locked'),{code:'EBUSY'});}}),{code:'EBUSY'});
 assert.deepEqual(await fs.readFile(t),old);
}));
test('partial write failure removes incomplete restore and retains original backup',()=>fixture(async(b,t)=>{
 const old=await fs.readFile(b);
 const io={...fs,open:async(...args)=>{const h=await fs.open(...args);return {writeFile:async(bytes)=>{await h.writeFile(bytes.subarray(0,32));throw Object.assign(Error('disk full'),{code:'ENOSPC'});},sync:()=>h.sync(),close:()=>h.close()};}};
 await assert.rejects(restoreWorkbookCopy(b,t,io),{code:'ENOSPC'});
 await assert.rejects(fs.stat(t),{code:'ENOENT'});assert.deepEqual(await fs.readFile(b),old);
}));

test('concurrent destination creation cannot overwrite or delete another workbook',()=>fixture(async(b,t)=>{
 const old=await fs.readFile(b);
 const io={...fs,link:async(staged,target)=>{await fs.copyFile(b,target);await fs.link(staged,target);}};
 await assert.rejects(restoreWorkbookCopy(b,t,io),{code:'EEXIST'});
 assert.deepEqual(await fs.readFile(t),old);
 assert.deepEqual((await fs.readdir(path.dirname(t))).sort(),['backup.xlsx','restored.xlsx']);
}));
test('access denied during publication retains backup and removes staging file',()=>fixture(async(b,t)=>{
 const old=await fs.readFile(b);
 await assert.rejects(restoreWorkbookCopy(b,t,{...fs,link:async()=>{throw Object.assign(Error('denied'),{code:'EACCES'});}}),{code:'EACCES'});
 assert.deepEqual(await fs.readFile(b),old);
 assert.deepEqual(await fs.readdir(path.dirname(t)),['backup.xlsx']);
}));

test('operator cancellation performs no restore or write',()=>fixture(async(b,t)=>{
 const {runRestore}=require('../scripts/restoreWorkbook.cjs');
 assert.deepEqual(await runRestore([b,t],{confirm:async()=> 'NO',restore:async()=>{throw Error('must not execute');}}),{status:'CANCELLED'});
 await assert.rejects(fs.stat(t),{code:'ENOENT'});
}));
test('confirmed operator restore uses actual verified XLSX copy',()=>fixture(async(b,t)=>{
 const {runRestore}=require('../scripts/restoreWorkbook.cjs');
 assert.equal((await runRestore([b,t],{confirm:async(s,d)=>{assert.equal(s,b);assert.equal(d,t);return 'RESTORE';}})).status,'RESTORED');
 assert.deepEqual(await fs.readFile(t),await fs.readFile(b));
}));
test('unsupported hard link fails closed without fallback or partial destination',()=>fixture(async(b,t)=>{
 for(const code of ['ENOTSUP','EXDEV','EBUSY']){
  await assert.rejects(restoreWorkbookCopy(b,t,{...fs,link:async()=>{throw Object.assign(Error(code),{code});}}),{code});
  await assert.rejects(fs.stat(t),{code:'ENOENT'});
  assert.deepEqual(await fs.readdir(path.dirname(t)),['backup.xlsx']);
 }
}));
