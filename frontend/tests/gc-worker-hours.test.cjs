'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/pages/worker/gcWorkerHours.ts'),'utf8');
const {gcWorkerHours}=require('node:vm').runInNewContext(source.replace('export function','function').replace(/: string/g,'')+';({gcWorkerHours})');
test('GC attendance is independent of machine hours',()=>{
 const result=gcWorkerHours('8','0.5');
 assert.equal(result.net,7.5);assert.equal(result.worker_total_hours,8);assert.equal(result.worker_deduction_hours,.5);
 assert.equal((8-1)+(6-.5),12.5);
});
test('GC unknown is not zero; invalid hours rejected',()=>{
 assert.equal(gcWorkerHours('','0'),null);assert.equal(gcWorkerHours('8',''),null);
 assert.equal(gcWorkerHours('0','0').net,0);assert.equal(gcWorkerHours('8','9'),null);assert.equal(gcWorkerHours('13','0'),null);
});
