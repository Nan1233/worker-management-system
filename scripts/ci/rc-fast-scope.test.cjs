'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {classify,legacyMatches}=require('./rc-fast-scope.cjs');
const paths=["desktop/tests/production-calculation-engine.test.cjs","desktop/tests/workbook1-process-export.test.cjs","desktop/tests/mai-do-december-formula-golden.test.cjs"];
const ref='refs/heads/fix/gc-accounting-completion';
const full={backend:true,frontend:true,desktop:true};
test('acceptance desktop regressions trigger full scope only on candidate branch',()=>{
 for(const p of paths){
  assert.deepEqual(classify([p],ref),full);
  assert.deepEqual(classify([p],'refs/heads/test'),{backend:false,frontend:false,desktop:true});
 }
 assert.deepEqual(classify(['desktop/README.md'],ref),{backend:false,frontend:false,desktop:true});
 assert.deepEqual(classify(['unknown'],ref),full);
});
test('legacy branches retain original heavy job paths and fail open for unknown diffs',()=>{
 for(const f of ["isolated-load-test.yml","task15-security-http.yml","rc-2026-12-09-browser-e2e.yml"]){
  for(const p of paths)assert.equal(legacyMatches(f,[p]),false);
  assert.equal(legacyMatches(f,['unknown']),true);
  assert.equal(legacyMatches(f,['.github/workflows/task15-security-http.yml']),true);
 }
 assert.equal(legacyMatches('isolated-load-test.yml',['backend/models/a.js']),true);
 assert.equal(legacyMatches('task15-security-http.yml',['backend/a.js']),true);
 assert.equal(legacyMatches('rc-2026-12-09-browser-e2e.yml',['frontend/a.ts']),true);
});
