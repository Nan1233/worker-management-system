'use strict';
const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-task18-smoke-'));
for(const key of ['userData','sessionData','cache','logs','crashDumps','temp']){const dir=path.join(root,key);fs.mkdirSync(dir);app.setPath(key,dir);}
app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('disable-component-update');app.commandLine.appendSwitch('no-proxy-server');
app.whenReady().then(async()=>{
 const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(':memory:');const sqlite=db.prepare('SELECT 1 AS n').get().n;db.close();
 const w=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
 w.webContents.session.webRequest.onBeforeRequest({urls:['<all_urls>']},(_d,cb)=>cb({cancel:true}));
 fs.writeFileSync(process.env.KTC_TASK18_SMOKE_RESULT,JSON.stringify({ready:app.isReady(),electron:process.versions.electron,node:process.versions.node,sqlite}));
 w.destroy();app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
