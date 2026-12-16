'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),http=require('node:http'),os=require('node:os');
const root=process.env.KTC_EXACT_TARGET;
assert.ok(root);
const load=name=>require(path.join(root,'desktop','electron',name+'.cjs'));
test('exact target HTTP transport uses actual isolated loopback', {timeout:15000},async()=>{
 const {createDesktopHttpTransport}=load('desktopHttpTransport');
 let attempts=0;
 const server=http.createServer((req,res)=>{
  if(req.url==='/retry'){attempts++;res.writeHead(attempts===1?503:200,{'Content-Type':'application/json'});return res.end(JSON.stringify(attempts===1?{message:'synthetic unavailable'}:{ok:true}));}
  if(req.url==='/slow'){res.writeHead(200);res.write('partial');return;}
  req.socket.destroy();
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
  const base='http://127.0.0.1:'+server.address().port;
  const t=createDesktopHttpTransport({apiBaseUrl:base,requestTimeoutMs:800});
  const r=await t.fetchWithTimeout(base+'/retry');assert.equal(r.status,503);assert.equal(await t.readApiError(r),'synthetic unavailable');assert.equal(attempts,1);
  await assert.rejects(t.fetchWithTimeout(base+'/slow'),{code:'API_TIMEOUT'});
  await assert.rejects(t.fetchWithTimeout(base+'/reset'),{code:'API_FETCH_FAILED'});
  assert.deepEqual(await (await t.fetchWithTimeout(base+'/retry')).json(),{ok:true});assert.equal(attempts,2);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
test('exact target IPC policy rejects foreign and child frames; accepts trusted main frame',()=>{
 const s=load('securityPolicy'), origin=s.DEFAULT_TRUSTED_WEB_ORIGIN;
 delete process.env.KTC_WEB_ORIGIN;
 const frame={url:origin+'/#/login'}, sender={isDestroyed:()=>false,mainFrame:frame};
 assert.equal(s.isTrustedIpcSender({sender,senderFrame:frame}),true);
 assert.equal(s.isTrustedIpcSender({sender,senderFrame:{url:frame.url}}),false);
 frame.url='http://127.0.0.1:1234';assert.equal(s.isTrustedIpcSender({sender,senderFrame:frame}),false);
 assert.throws(()=>s.assertTrustedIpcSender({sender,senderFrame:frame}),{code:'KTC_IPC_FORBIDDEN'});
});
test('exact target paths and export root use isolated actual filesystem only',()=>{
 const p=load('platformPaths'),e=load('excelExportRoot'),home=os.homedir();
 assert.equal(home,process.env.USERPROFILE);
 assert.equal(p.getDesktopDataRoot(),path.join(home,'AppData','Local','KTC-Worker-Management'));
 const scratch=path.join(home,'scratch');
 assert.equal(e.resolveExportRoot(scratch),scratch);
 const f=path.join(scratch,'witness.txt');fs.writeFileSync(f,'synthetic');assert.equal(fs.readFileSync(f,'utf8'),'synthetic');
 assert.throws(()=>e.resolveExportRoot('invalid'+String.fromCharCode(1)),{code:'EXPORT_ROOT_INVALID'});
 assert.equal(e.resolveExportRoot(''),e.LOCAL_FALLBACK_EXPORT_ROOT);
 assert.ok(e.LOCAL_FALLBACK_EXPORT_ROOT.startsWith(home+path.sep));
});
