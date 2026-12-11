'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Execute the actual main-process orchestration with injected I/O, without
// starting Electron or touching real workbooks, accounts or network services.
const source = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');
const start = source.indexOf('async function performSync({');
const end = source.indexOf('async function syncAllProcessExcel(', start);
assert.ok(start >= 0 && end > start, 'yearly orchestration must be available');
function harness(failing) {
  const calls = [];
  const run = vm.runInNewContext(source.slice(start, end) + '\nperformSync;', {
    assertDate(date) { assert.match(date, /^\d{4}-\d{2}-\d{2}$/); },
    getExportRoot: () => 'synthetic-root',
    writeLog: async () => {},
    normalizeError: error => ({code: error.code}),
    performSyncSingleMonth: async ({date}) => {
      const month = date.slice(0, 7);
      calls.push(month);
      if (failing.has(month)) throw Object.assign(new Error('locked workbook'), {code:'EBUSY'});
      if (month === '2026-12') return {success:false, skipped:true, files:[]};
      return {success:true, primarySavedCount:1, files:[{path:month+'.xlsx'}]};
    }
  });
  return {run, calls};
}
const plain = value => JSON.parse(JSON.stringify(value));
test('partial yearly export retains all month outcomes and retries only failed months', async () => {
  const failing = new Set(['2026-02','2026-09']);
  const {run,calls} = harness(failing);
  const first = plain(await run({date:'2026-01-01',source:'manual'}));
  assert.equal(first.success,false);
  assert.equal(first.partialSuccess,true);
  assert.equal(first.months.length,12);
  assert.equal(first.successfulMonthCount,9);
  assert.equal(first.skippedMonthCount,1);
  assert.deepEqual(first.failedMonths,['2026-02','2026-09']);
  assert.equal(first.months[1].code,'EBUSY');
  assert.equal(first.files.length,9);
  assert.equal(calls.length,12);
  failing.delete('2026-02');
  const retry = plain(await run({date:first.date,source:'manual',months:first.failedMonths,expectedRoot:first.rootFolder}));
  assert.deepEqual(calls.slice(12),['2026-02','2026-09']);
  assert.equal(retry.partialSuccess,true);
  assert.deepEqual(retry.failedMonths,['2026-09']);
  assert.deepEqual(retry.months.map(m=>m.yearMonth),first.failedMonths);
  assert.equal(retry.months[0].success,true);
  failing.clear();
  const last = plain(await run({date:first.date,source:'manual',months:retry.failedMonths,expectedRoot:first.rootFolder}));
  assert.deepEqual(calls.slice(14),['2026-09']);
  assert.equal(last.success,true);
  assert.deepEqual(last.failedMonths,[]);
  for(const month of first.months.filter(m=>m.success || m.skipped)){
    assert.equal(calls.filter(m=>m===month.yearMonth).length,1);
  }
});
test('changed export root rejects retry before touching any month', async () => {
  const {run,calls}=harness(new Set());
  await assert.rejects(run({date:'2026-01-01',source:'manual',months:['2026-02'],expectedRoot:'different-root'}),/Thư mục xuất Excel đã thay đổi/);
  assert.deepEqual(calls,[]);
});

test('manual export queue serializes retry with an in-flight yearly export and recovers after failure', async () => {
  const begin=source.indexOf('function enqueueManualExcelSync(');
  const end=source.indexOf('function sendRenderer(',begin);
  const calls=[];
  let releaseFirst;
  const gate=new Promise(resolve=>{releaseFirst=resolve;});
  let entered;
  const firstEntered=new Promise(resolve=>{entered=resolve;});
  const queue=vm.runInNewContext('let manualSyncTail=Promise.resolve(), queuedManualSyncCount=0;\n'+source.slice(begin,end)+'\nenqueueManualExcelSync;',{
    quitting:false,writeLog:async()=>{},
    syncAllProcessExcel:async request=>{
      calls.push(request.id);
      if(request.id==='annual'){entered();await gate;throw new Error('network failure');}
      return {success:true};
    }
  });
  const annual=queue({id:'annual',date:'2026-01-01'});
  const rejected=assert.rejects(annual,/network failure/);
  await firstEntered;
  const retry=queue({id:'retry',date:'2026-01-01',months:['2026-02']});
  await Promise.resolve();
  assert.deepEqual(calls,['annual']);
  releaseFirst();
  await rejected;
  assert.equal((await retry).success,true);
  assert.deepEqual(calls,['annual','retry']);
});
