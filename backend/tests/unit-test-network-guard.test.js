'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const guard = path.resolve(__dirname,'../scripts/unit-test-network-guard.cjs');
test('isolated network guard rejects external TCP before connecting', () => {
  const result = spawnSync(process.execPath,['--require',guard,'-e',`
    const assert=require('node:assert/strict');
    const net=require('node:net');
    for(const args of [[{host:'192.0.2.1',port:3306}],[3306,'example.invalid'],['test-pipe']]){
      assert.throws(()=>new net.Socket().connect(...args),{code:'KTC_TEST_NETWORK_BLOCKED'});
    }
  `],{encoding:'utf8',timeout:5000});
  assert.equal(result.status,0,result.stderr||result.error?.message);
});
test('isolated network guard preserves local HTTP test sockets', () => {
  const result = spawnSync(process.execPath,['--require',guard,'-e',`
    const http=require('node:http');
    const assert=require('node:assert/strict');
    const server=http.createServer((req,res)=>res.end('ok'));
    server.listen(0,'127.0.0.1',()=>{
      http.get({host:'127.0.0.1',port:server.address().port},res=>{
        let body='';
        res.on('data',chunk=>body+=chunk);
        res.on('end',()=>{assert.equal(body,'ok');server.close();});
      }).on('error',err=>{server.close();throw err;});
    });
  `],{encoding:'utf8',timeout:5000});
  assert.equal(result.status,0,result.stderr||result.error?.message);
});
