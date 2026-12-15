'use strict';
const fs=require('node:fs/promises');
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
  const handle=await io.open(target,'wx');
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    if(!(await io.readFile(target)).equals(bytes)) throw Error('Restore verification failed');
  } catch(error) {
    await io.rm(target,{force:true}).catch(()=>{});
    throw error;
  }
  return target;
}
module.exports={validateWorkbook,readVerifiedBackup,restoreWorkbookCopy};
