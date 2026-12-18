'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../../desktop/electron/originalProcessExcelTemplate.cjs'),'utf8');
test('original template module loads without Node and provider supplies canonical template',async()=>{
  const context={module:{exports:{}},require:()=>{throw new Error('Unexpected Node dependency');}};
  vm.runInNewContext(source,context);
  const api=context.module.exports;
  for(const code of ['GC','MAI','DO','CAN','EP','XLBV','K1','K2']){
    const expected=api.WORKBOOK1_FORMS[code]||api.FORMS[code];
    let calls=0;
    const ExcelJS={Workbook:class {constructor(){this.xlsx={load:async bytes=>assert.equal(bytes.byteLength,3)};}getWorksheet(){return null;}}};
    await assert.rejects(api.renderOriginalProcessTemplate({ExcelJS,code,templateProvider:{read:async name=>{calls++;assert.equal(name,expected.file);return new Uint8Array(3);}}}),/thiếu sheet/);
    assert.equal(calls,1);
    await assert.rejects(api.renderOriginalProcessTemplate({ExcelJS,code}),/provider is required/);
    await assert.rejects(api.renderOriginalProcessTemplate({ExcelJS,code,templateProvider:{read:async()=>new Uint8Array(0)}}),/Missing Excel template/);
  }
});
