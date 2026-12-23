'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
for(const [file,formatter] of [['manager/Statistics.tsx','num'],['management/ProcessTrackingDetail.tsx','n']]) {
 test(file+' preserves unknown machine hours',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../src/pages',file),'utf8');
  assert.ok(source.includes('total_machine_hours:number|null'));
  assert.ok(source.includes('machine_hours:number|null'));
  assert.ok(source.includes('const '+formatter+'=(v:number|null)=>v==null?"—"'));
 });
}
