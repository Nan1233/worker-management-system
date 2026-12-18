'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'../../desktop/electron');
test('shared Excel editable metadata works without Node globals',()=>{
 const ctx={module:{exports:{}}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'excelSyncEditable.cjs'),'utf8'),ctx);
 const api=ctx.module.exports;
 const original={work_date:'2026-12-14',tt_ok:9,deductions:[{deduction_type_id:2,hours:1}]};
 const result=api.normalizeEditable({ok:0},[],null,original);
 assert.equal(result.tt_ok,0);
 assert.equal(result.work_date,original.work_date);
 assert.equal(result.deductions[0].hours,1);
 assert.equal(api.normalizeOperationMode('MÁY'),'MACHINE');
});
