'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {canonical,compare,orders,modes}=require('./task16-controlled-lint.cjs');
const cwd='/fixture/frontend';
const row=(file,patch={})=>({filePath:cwd+'/'+file,messages:[],errorCount:0,warningCount:0,fatalErrorCount:0,...patch});
test('native lint parity rejects missing, duplicate and changed diagnostics',()=>{
 const msg={ruleId:'react-hooks/static-components',severity:2,message:'test',line:2,column:3};
 const a=canonical([row('a.ts'),row('b.tsx',{messages:[msg],errorCount:1})],cwd);
 compare(a,canonical([row('b.tsx',{messages:[msg],errorCount:1}),row('a.ts')],cwd));
 assert.throws(()=>canonical([row('a.ts'),row('a.ts')],cwd),/duplicate/);
 assert.throws(()=>compare(a,canonical([row('a.ts')],cwd)));
 for(const patch of [{severity:1},{line:4},{column:9},{ruleId:'other'},{message:'changed'}])assert.throws(()=>compare(a,canonical([row('a.ts'),row('b.tsx',{messages:[{...msg,...patch}],errorCount:1})],cwd)));
 assert.throws(()=>compare(a,canonical([row('a.ts'),row('b.tsx',{messages:[msg],errorCount:0})],cwd)));
 for(let i=0;i<3;i++)assert.deepEqual(orders.map(o=>o[i]).sort(),[...modes].sort());
});
