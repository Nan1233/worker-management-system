'use strict';
// Actual electron-updater generic provider and Electron net executor; inert payload only.
const {app}=require('electron'),http=require('node:http'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {GenericProvider}=require('electron-updater/out/providers/GenericProvider');
const {ElectronHttpExecutor}=require('electron-updater/out/electronHttpExecutor');
async function run(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-updater-'));const payload=Buffer.from('inert virtual updater payload');const sha512=crypto.createHash('sha512').update(payload).digest('base64');let mode='good',requests=[];
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://127.0.0.1').pathname;requests.push(p);
  if(p==='/beta.yml')return res.end('version: 9.9.9-beta.1\nfiles:\n  - url: payload.bin\n    sha512: '+sha512+'\n    size: '+payload.length+'\npath: payload.bin\nsha512: '+sha512+'\n');
  if(p!=='/payload.bin'){res.writeHead(404).end();return;}
  if(mode==='interrupt'){res.writeHead(200,{'Content-Length':payload.length});res.write(payload.subarray(0,3));return setTimeout(()=>res.destroy(),50);}
  res.end(mode==='bad'?Buffer.from('wrong bytes'):payload);
 });
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const url='http://127.0.0.1:'+server.address().port+'/',executor=new ElectronHttpExecutor();
  const provider=new GenericProvider({provider:'generic',url,channel:'beta'},{channel:'beta',isAddNoCacheQuery:false},{platform:'win32',executor,isUseMultipleRangeRequest:false});
  const info=await provider.getLatestVersion();assert.equal(info.version,'9.9.9-beta.1');const files=provider.resolveFiles(info);assert.equal(files.length,1);assert.equal(files[0].url.href,url+'payload.bin');assert.equal(files[0].info.sha512,sha512);
  const {CancellationToken}=require('builder-util-runtime');
  const download=async(name)=>{const dest=path.join(root,name);await executor.download(files[0].url,dest,{sha512,cancellationToken:new CancellationToken()});return fs.readFileSync(dest);};
  mode='interrupt';await assert.rejects(download('interrupt.bin'));mode='bad';await assert.rejects(download('bad.bin'),/checksum|digest|sha512/i);mode='good';assert.deepEqual(await download('good.bin'),payload);
  assert.ok(requests.includes('/beta.yml'));assert.ok(requests.filter(p=>p==='/payload.bin').length>=3);
  console.log(JSON.stringify({status:'SIMULATED_SERVICE_PASS',scope:'actual GenericProvider + ElectronHttpExecutor; inert bytes; no install or full AppUpdater version decision',version:info.version,sha512,requests:requests.length}));
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});}
}
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
