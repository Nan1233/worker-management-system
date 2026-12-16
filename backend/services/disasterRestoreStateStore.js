'use strict';
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const path = require('node:path');
const os = require('node:os');

function stateDir() { return path.resolve(process.env.KTC_RESTORE_STATE_DIR || path.join(os.tmpdir(), 'ktc-restore-state')); }
function validateRestoreId(id) {
  const value=String(id||'').trim();
  if(!/^restore_[A-Za-z0-9_-]+$/.test(value)) { const e=new Error('restore_id không hợp lệ'); e.code='RESTORE_ID_INVALID'; throw e; }
  return value;
}
function resolveStateFile({restoreId,stateFile}={}) {
  if(stateFile) return path.resolve(stateFile);
  return path.join(stateDir(), `${validateRestoreId(restoreId)}.json`);
}
async function readState(options={}) {
  const file=resolveStateFile(options);
  try { return {file,state:JSON.parse(await fs.readFile(file,'utf8'))}; }
  catch(e){ const err=new Error('Restore state file không hợp lệ/không tồn tại'); err.code='RESTORE_STATE_INVALID'; throw err; }
}
async function createStateExclusive(file,state,{fsImpl=fs}={}) {
  await fsImpl.mkdir(path.dirname(file),{recursive:true});
  await fsImpl.writeFile(file,JSON.stringify(state,null,2),{encoding:'utf8',flag:'wx',mode:0o600});
  return file;
}
async function writeStateAtomic(file,state,{fsImpl=fs,uuid=crypto.randomUUID}={}) {
  await fsImpl.mkdir(path.dirname(file),{recursive:true});
  const temp=file+'.'+uuid()+'.tmp';
  try {
    await fsImpl.writeFile(temp,JSON.stringify(state,null,2),{encoding:'utf8',flag:'wx',mode:0o600});
    await fsImpl.rename(temp,file);
  } finally {
    await fsImpl.rm(temp,{force:true}).catch(()=>{});
  }
  return file;
}
async function writeState(file,state){ return writeStateAtomic(file,state); }
module.exports={stateDir,validateRestoreId,resolveStateFile,readState,writeState,createStateExclusive,writeStateAtomic};
