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

test('browser worker abort after listener registration terminates before posting templates',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const client=fs.readFileSync(path.join(__dirname,'../src/workers/browserV6Client.js'),'utf8');
 assert.match(client,/addEventListener\('abort',abort,\{once:true\}\);\s*\/\/[^\n]*\n\s*if\(signal\?\.aborted\)\{abort\(\);return;\}/);
 assert.match(client,/if\(done\)return;\s*try\{worker\.postMessage/);
});

test('browser workbook worker rejects non-approved and cross-process payloads before builder import',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const worker=fs.readFileSync(path.join(__dirname,'../src/workers/browserV6.worker.js'),'utf8');
 assert.match(worker,/dataSource !== 'tidb\.production_reports\.approved'/);
 assert.match(worker,/Array\.isArray\(payload\.selectedProcessCodes\)/);
 assert.match(worker,/reports\.some\(report => !report/);
 assert.match(worker,/\.toLowerCase\(\) !== 'approved'/);
 assert.ok(worker.indexOf('Unapproved workbook report') < worker.indexOf('await import('));
});

test('browser V6 guards report and template counts before importing workbook builder',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../src/workers/browserV6.worker.js'),'utf8');
 assert.match(source,/reports\.length > 20000/);
 assert.match(source,/Object\.keys\(templates\)\.length !== 1/);
 assert.match(source,/bytes\.byteLength > 20 \* 1024 \* 1024/);
 assert.ok(source.indexOf('Excel export exceeds browser resource limits') < source.indexOf('await import('));
});
