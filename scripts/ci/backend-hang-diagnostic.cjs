'use strict';
const { spawn } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { availableParallelism } = require('node:os');
const path = require('node:path');
const allFiles = [
  "tests/inspection-k2-workbook.test.js",
  "tests/shared-machine-accounting-flow.test.js",
  "tests/mai-do-monthly-summary.test.js",
  "tests/can-quantity-detail-regression.test.js",
  "tests/common-process-excel-row-values.test.js",
  "tests/can-ep-machine-policy.test.js",
  "tests/dashboard-plan-accounting.contract.test.js",
  "tests/gc-monthly-score-summary.test.js",
  "tests/xlbv-workbook-arithmetic.test.js",
  "tests/xlbv-mapping-candidate.test.js",
  "tests/xlbv-persistence.test.js",
  "tests/xlbv-saved-summary.test.js",
  "tests/xlbv-workbook-sheets.test.js",
  "tests/task16-master-validation.test.js",
  "tests/submit-profiler.test.js",
  "tests/task16-persistence-duplicate.test.js",
  "tests/production-temp-facade-atomicity.test.js",
  "tests/production-temp-audit-existence.test.js"
];
const selected=process.argv.slice(2);
if(selected.some(file=>!allFiles.includes(file)))throw Error('Unknown regression file');
const files=selected.length?selected:allFiles;
const timeoutMs = 15000;
const concurrency = Math.min(4, availableParallelism());
const probe = path.resolve(__dirname,'backend-resource-probe.cjs');
async function run(file) {
  const start = performance.now();
  console.log('TEST_START '+file);
  return new Promise(resolve => {
    let output='', timedOut=false;
    const child=spawn(process.execPath,['--require',probe,'--test','--test-reporter=tap',file],{
      cwd:path.resolve(__dirname,'../../backend'),
      env:{...process.env,KTC_DIAGNOSTIC_FILE:file},
      stdio:['ignore','pipe','pipe'],detached:true
    });
    const collect=chunk=>{output+=chunk.toString(); if(output.length>200000)output=output.slice(-200000);};
    child.stdout.on('data',collect);child.stderr.on('data',collect);
    const timer=setTimeout(()=>{
      timedOut=true;
      try {process.kill(-child.pid,'SIGTERM');}catch{}
      const kill=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL');}catch{}},1000);
      kill.unref();
    },timeoutMs);
    child.on('error',error=>{clearTimeout(timer);console.log('TEST_END '+JSON.stringify({file,error:error.code||error.name,durationMs:Math.round(performance.now()-start)}));resolve(false);});
    child.on('close',(code,signal)=>{
      clearTimeout(timer);
      // Only emit structural TAP counts and resource type names. Never dump
      // environment variables, full diagnostic reports, SQL or test payloads.
      const safe=output.split(/\r?\n/).filter(l=>/^(?:# (?:tests|pass|fail|cancelled|skipped|duration_ms) \d|(?:not )?ok \d+(?: -|$)|# KTC_RESOURCE_TYPES )/.test(l)).map(l=>l.startsWith('# KTC_RESOURCE_TYPES ')?l:l.replace(/^(not ok|ok) (\d+).*$/,'$1 $2'));
      for(const l of safe)console.log(file+' '+l);
      const assertionSummary=/# pass [1-9]\d*/.test(output)&&/# fail 0\b/.test(output);
      const status=timedOut?(assertionSummary?'ASSERTIONS_PASSED_PROCESS_TIMEOUT':'TIMEOUT'):(code===0?'PASS':'FAIL');
      console.log('TEST_END '+JSON.stringify({file,code,signal,status,durationMs:Math.round(performance.now()-start)}));
      resolve(!timedOut&&code===0);
    });
  });
}
(async()=>{
  let next=0; const results=[];
  await Promise.all(Array.from({length:concurrency},async()=>{while(next<files.length){const file=files[next++];results.push(await run(file));}}));
  console.log('DIAGNOSTIC_SUMMARY '+JSON.stringify({total:files.length,passed:results.filter(Boolean).length,failed:results.filter(x=>!x).length}));
  if(results.length!==files.length||results.some(x=>!x))process.exitCode=1;
})().catch(e=>{console.error(e.name);process.exitCode=1;});
