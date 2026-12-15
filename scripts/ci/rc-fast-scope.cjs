'use strict';
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const acceptanceRef='refs/heads/fix/gc-accounting-completion';
const desktopAcceptancePaths=new Set(["desktop/tests/production-calculation-engine.test.cjs","desktop/tests/workbook1-process-export.test.cjs","desktop/tests/mai-do-december-formula-golden.test.cjs"]);
const legacyPaths={
 "isolated-load-test.yml": [
  ".github/workflows/task15-security-http.yml",
  ".github/workflows/isolated-load-test.yml",
  "backend/database/KTC_FULL_DATABASE_CANONICAL_20260817.sql",
  "backend/scripts/testWorkerLoad.cjs",
  "scripts/zero-cost/extract-synthetic-schema.cjs",
  "scripts/zero-cost/seed-load-fixture.cjs",
  "scripts/zero-cost/worker-write-burst.cjs",
  "scripts/zero-cost/burst-telemetry.cjs",
  "scripts/zero-cost/backend-cpu-profile.cjs",
  ".github/workflows/rc-fast-ci.yml",
  "backend/tests/task16-master-validation.test.js",
  "backend/models/**",
  "backend/services/**",
  "backend/routes/**",
  "backend/middleware/**",
  "backend/utils/submitProfiler.js",
  "backend/utils/dateKey.js",
  "backend/controllers/productionTempControllerUtils.js",
  "scripts/zero-cost/capture-commit-diagnostics.sh",
  "scripts/zero-cost/summarize-submit-profile.cjs",
  "backend/tests/submit-profiler.test.js"
 ],
 "task15-security-http.yml": [
  "backend/**",
  ".github/workflows/task15-security-http.yml"
 ],
 "rc-2026-12-09-browser-e2e.yml": [
  ".github/workflows/task15-security-http.yml",
  ".github/workflows/rc-2026-12-09-browser-e2e.yml",
  "frontend/**",
  "backend/**",
  "shared/**"
 ]
};
function legacyMatches(workflow,paths){
 const patterns=legacyPaths[workflow];
 if(!patterns)throw Error('Unknown workflow');
 return paths.some(p=>p==='unknown'||patterns.some(pattern=>pattern.endsWith('/**')?p.startsWith(pattern.slice(0,-2)):p===pattern));
}
function classify(paths,ref='') {
 if(ref===acceptanceRef&&paths.some(p=>desktopAcceptancePaths.has(p)))return {backend:true,frontend:true,desktop:true};
 const result={backend:false,frontend:false,desktop:false};
 for(const file of paths){
  if(file.startsWith('docs/') || /^(README|CHANGELOG)\.md$/.test(file))continue;
  if(file.startsWith('frontend/'))result.frontend=true;
  else if(file.startsWith('desktop/'))result.desktop=true;
  else if(file.startsWith('backend/')){result.backend=true;result.frontend=true;result.desktop=true;}
  else {result.backend=true;result.frontend=true;result.desktop=true;}
 }
 return result;
}
function main(){
 let paths;
 try {
  if(process.env.EVENT!=='push'||!/^[a-f0-9]{40}$/.test(process.env.BEFORE||'')||/^0+$/.test(process.env.BEFORE))throw Error('unknown base');
  paths=execFileSync('git',['diff','--name-only','-z',process.env.BEFORE,'HEAD'],{encoding:'utf8'}).split('\0').filter(Boolean);
 }catch{paths=['unknown'];}
 if(process.argv[2]==='--legacy'){
  const run=legacyMatches(process.argv[3],paths);
  fs.appendFileSync(process.env.GITHUB_OUTPUT,'run='+run+'\n');
  console.log(JSON.stringify({paths,run}));
 }else{
 const result=process.env.GITHUB_REF==='refs/heads/validation/task16-fast-lint-cache'?{backend:true,frontend:true,desktop:true}:classify(paths,process.env.GITHUB_REF);
 fs.appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(result).map(([k,v])=>k+'='+v+'\n').join(''));
 console.log(JSON.stringify({paths,result}));
 }
}
if(require.main===module)main();
module.exports={classify,legacyMatches,main};
