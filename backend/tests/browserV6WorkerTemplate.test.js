'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.resolve(__dirname,'../../desktop/electron/workerReportTemplateLocal.v2.cjs'),'utf8');
test('worker template provider needs no filesystem or Node globals',async()=>{
  const start=source.indexOf('async function getTemplateBuffer(');
  const end=source.indexOf('function cellText(',start);
  assert.ok(start>=0 && end>start);
  const read=vm.runInNewContext(source.slice(start,end)+';getTemplateBuffer',{TEMPLATE_NAME:'test.xlsx',Buffer});
  let calls=0;
  const result=await read(null,{read:async name=>{assert.equal(name,'test.xlsx');calls++;return new Uint8Array([1,2,3]);}});
  assert.equal(calls,1);
  assert.deepEqual([...result.buffer],[1,2,3]);
  await assert.rejects(read(null),/provider is required/);
  await assert.rejects(read(null,{read:async()=>new Uint8Array()}),/Missing worker Excel template/);
});
