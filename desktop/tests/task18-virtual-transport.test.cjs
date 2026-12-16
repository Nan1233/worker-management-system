'use strict';
// Exercise actual dependency HTTP digest stream on a synthetic payload, not a KTC package.
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto'),{pipeline}=require('node:stream/promises'),{Writable}=require('node:stream');
const {DigestTransform}=require('builder-util-runtime');
test('loopback update payload: metadata, interrupted transfer, digest rejection and retry',async()=>{
 const payload=Buffer.from('synthetic update payload only');const sha512=crypto.createHash('sha512').update(payload).digest('base64');
 const server=http.createServer((req,res)=>{
  if(req.url==='/beta.yml'){res.setHeader('Content-Type','text/plain');return res.end('version: 9.9.9-beta.1\nfiles:\n  - url: payload.bin\n    sha512: '+sha512+'\n    size: '+payload.length+'\n');}
  if(req.url==='/interrupted'){res.writeHead(200,{'Content-Length':payload.length});res.write(payload.subarray(0,3));return setTimeout(()=>res.destroy(),50);}
  if(req.url==='/bad')return res.end(Buffer.from('incorrect payload'));
  if(req.url==='/payload.bin')return res.end(payload);
  res.writeHead(404).end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const get=p=>new Promise((resolve,reject)=>http.get(origin+p,resolve).on('error',reject));
 const chunks=[];for await(const b of await get('/beta.yml'))chunks.push(b);
 try{
  const metadata=Buffer.concat(chunks).toString();assert.match(metadata,/version: 9\.9\.9-beta\.1/);assert.ok(metadata.includes(sha512));
  async function download(p){const parts=[];const response=await get(p);assert.equal(response.statusCode,200);await pipeline(response,new DigestTransform(sha512,'sha512','base64'),new Writable({write(b,e,cb){parts.push(b);cb();}}));return Buffer.concat(parts);}
  await assert.rejects(download('/interrupted'));
  await assert.rejects(download('/bad'),/checksum|digest|sha512/i);
  assert.deepEqual(await download('/payload.bin'),payload);
  console.log('TASK18_SIMULATED_SERVICE_PASS real HTTP and builder-util-runtime digest; no installer or updater-provider claim');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
