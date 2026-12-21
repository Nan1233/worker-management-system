const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('browser worker uses canonical builder and transfers workbook bytes',()=>{
 const root=path.resolve(__dirname,'../src/workers');
 const worker=fs.readFileSync(path.join(root,'browserV6.worker.js'),'utf8');
 const client=fs.readFileSync(path.join(root,'browserV6Client.js'),'utf8');
 assert.match(worker,/excelExportContractPatch\.v6\.cjs/);
 assert.match(worker,/\[bytes\]/);
 assert.match(worker,/partialProcessData/);
 assert.match(client,/worker\.terminate\(\)/);
 assert.doesNotMatch(worker,/fetch\(|localStorage|node:fs/);
});
