'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { getDesktopDataRoot } = require('../electron/platformPaths.cjs');
const fatal = /\b(?:RENDER_PROCESS_GONE|RENDERER_LOAD_FAILED|RENDERER_OFFLINE_PAGE|MAIN_UNCAUGHT_EXCEPTION|MAIN_UNHANDLED_REJECTION|UNCAUGHT_EXCEPTION|UNHANDLED_REJECTION|BUNDLED_FE_SETUP_FAILED|ELECTRON_CHILD_PROCESS_GONE)\b/;
function verdict(log, exited, expired) {
  if (fatal.test(log)) throw Error('Startup crash or renderer failure');
  if (exited) throw Error('Application exited before smoke completed');
  if (/\[INFO\] TRUSTED_FRONTEND_PAINTED\b/.test(log) && /\[INFO\] FRONTEND_DID_FINISH_LOAD\b/.test(log)) return true;
  if (expired) throw Error('Timed out waiting for trusted renderer paint');
  return false;
}
function kill(pid) { if (pid) spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {stdio:'ignore', timeout:15000}); }
function launch(exe,args) {
  const child=spawn(exe,args,{stdio:'ignore',windowsHide:false});
  const state={child,exited:false,error:null};
  child.once('error',e=>{state.error=e;state.exited=true;});
  child.once('exit',()=>{state.exited=true;});
  return state;
}
async function install(exe, target) {
  const state=launch(exe,['/S','/D='+target]);
  try {
    const deadline=Date.now()+180000;
    while(!state.exited && Date.now()<deadline) await sleep(500);
    if(state.error || !state.exited || state.child.exitCode!==0) throw Error('Setup failed or timed out');
  } finally { if(!state.exited) kill(state.child.pid); }
}
async function smoke(exe,label,root) {
  const logPath=path.join(root,'logs','desktop.log');
  const launcherPath=path.join(root,'desktop-launcher.log');
  const size=p=>fs.existsSync(p)?fs.statSync(p).size:0;
  const offsets=[size(logPath),size(launcherPath)];
  const read=(p,i)=>fs.existsSync(p)?fs.readFileSync(p).subarray(offsets[i]).toString('utf8'):'';
  // The workflow enforces executable-scoped outbound blocking. Do not introduce a proxy into the packaged HTTPS protocol path.
  const state=launch(exe,[]);
  try {
    const deadline=Date.now()+120000;
    while(true) {
      if(state.error) throw state.error;
      const log=read(logPath,0)+'\n'+read(launcherPath,1);
      if(verdict(log,state.exited,Date.now()>=deadline)) {
        if(label==='Portable' && !fs.existsSync(path.join(process.env.KTC_SMOKE_PORTABLE_TARGET,'KTC Production Control.exe'))) throw Error('Portable executable outside expected firewall target');
        await sleep(3000);
        verdict(read(logPath,0)+'\n'+read(launcherPath,1),state.exited,true);
        console.log('TASK18_RUNTIME_PASS '+label);
        return;
      }
      await sleep(500);
    }
  } catch(error) {
    // Only event names, never renderer payloads or credentials, enter CI output.
    const log=read(logPath,0)+'\n'+read(launcherPath,1);
    const events=log.split(/\r?\n/).flatMap(line=>{const m=line.match(/\[(?:INFO|WARN|ERROR)\] ([A-Z_]+)\b/);if(m)return [m[1]];try{return [JSON.parse(line).event].filter(v=>typeof v==='string'&&/^[A-Z_]+$/.test(v));}catch{return [];}});
    console.error('TASK18_RUNTIME_EVENTS',label,events.join(','));throw error;
  } finally { kill(state.child.pid); }
}
async function main() {
  if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted') throw Error('Requires disposable GitHub-hosted Windows runner');
  if(require('../package.json').ktcDeploymentEnvironment!=='test') throw Error('TEST profile required');
  const release=path.join(__dirname,'..','release');
  const setup=path.join(release,'KTC-Production-Control-Setup.exe');
  const portable=path.join(release,'KTC-Production-Control.exe');
  for(const p of [setup,portable]) if(!fs.existsSync(p)) throw Error('Missing artifact: '+p);
  const root=path.join(getDesktopDataRoot(),'UserData');
  if(fs.existsSync(root)) throw Error('Expected clean disposable user profile');
  const target=process.env.KTC_SMOKE_SETUP_TARGET;
  const portableTarget=process.env.KTC_SMOKE_PORTABLE_TARGET;
  if(!target||!portableTarget||fs.existsSync(target)||fs.existsSync(portableTarget))throw Error('Fresh firewall-scoped targets required');
  try {
    await install(setup,target);
    const installed=path.join(target,'KTC Production Control.exe');
    if(!fs.existsSync(installed)) throw Error('Installed executable missing');
    await smoke(installed,'Setup',root);
    await smoke(portable,'Portable',root);
  } finally {
    // Dedicated hosted runner only; also catches detached portable children.
    spawnSync('taskkill.exe',['/IM','KTC Production Control.exe','/T','/F'],{stdio:'ignore',timeout:15000});
  }
}
if(require.main===module) main().catch(e=>{console.error('TASK18_RUNTIME_FAIL',e.message);process.exitCode=1;});
module.exports={verdict};
