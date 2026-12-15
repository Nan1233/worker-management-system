'use strict';
const path=require('node:path');
const {createInterface}=require('node:readline/promises');
const {restoreWorkbookCopy}=require('../electron/verifiedWorkbookBackup.cjs');
async function runRestore(args,{confirm,restore=restoreWorkbookCopy}={}) {
 if(args.length!==2||args.some(p=>path.extname(p).toLowerCase()!=='.xlsx')) throw Error('Usage: node scripts/restoreWorkbook.cjs <backup.xlsx> <new-local-copy.xlsx>');
 const [source,target]=args.map(p=>path.resolve(p));
 if(source.toLowerCase()===target.toLowerCase()) throw Error('Restore requires a separate destination');
 if(typeof confirm!=='function'||await confirm(source,target)!=='RESTORE') return {status:'CANCELLED'};
 await restore(source,target);
 return {status:'RESTORED',target};
}
if(require.main===module){
 const rl=createInterface({input:process.stdin,output:process.stdout});
 runRestore(process.argv.slice(2),{confirm:async(s,t)=>{
  if(!process.stdin.isTTY) throw Error('Interactive confirmation required');
  return rl.question('Restore '+s+' to '+t+' (no overwrite). Type RESTORE: ');
 }}).then(r=>console.log(r.status,r.target||'')).catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>rl.close());
}
module.exports={runRestore};
