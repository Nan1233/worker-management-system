'use strict';
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const ExcelJS=()=>require('exceljs');
async function validateWorkbook(buffer) {
  const workbook=new (ExcelJS().Workbook)();
  await workbook.xlsx.load(buffer);
  if(!workbook.worksheets.length) throw Error('Backup workbook has no worksheets');
  return buffer;
}
async function readVerifiedBackup(file, io=fs) {
  return validateWorkbook(await io.readFile(file));
}
// Restore to a separate, previously absent path. Never overwrite a live workbook.
async function restoreWorkbookCopy(backup,target,io=fs) {
  const bytes=await readVerifiedBackup(backup,io);
  const staged=target+'.'+randomUUID()+'.restore.tmp';
  const handle=await io.open(staged,'wx');
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    if(!(await io.readFile(staged)).equals(bytes)) throw Error('Restore verification failed');
    // Atomic no-replace publication; unsupported filesystems fail closed.
    await io.link(staged,target);
  } finally {
    await io.rm(staged,{force:true});
  }
  return target;
}
module.exports={validateWorkbook,readVerifiedBackup,restoreWorkbookCopy};
