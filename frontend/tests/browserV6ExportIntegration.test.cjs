const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.resolve(__dirname,'../src',p),'utf8');
test('browser V6 export uses scoped endpoints only and releases resources',()=>{
 const s=read('services/browserV6Export.ts');
 assert.match(s,/browser-v6/);assert.match(s,/base\+"\/data"/);assert.match(s,/base\+"\/template"/);assert.match(s,/revokeObjectURL/);assert.doesNotMatch(s,/render-proxy|syncAllExcel/);
 const page=read('pages/manager/ApprovedReportsDesktopActions.tsx');
 assert.match(page,/if \(!canExport\) return <ApprovedReports/);assert.match(page,/BrowserV6ExportActions/);
 const client=read('workers/browserV6Client.js');assert.match(client,/worker\.terminate/);assert.match(client,/removeEventListener/);
});
