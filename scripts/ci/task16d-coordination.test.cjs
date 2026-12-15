'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'../../.github/workflows',n),'utf8');
test('FAST precedes every mandatory acceptance workflow on the same ref',()=>{
 const s=read('task16d-coordinated.yml');
 assert.match(s,/branches: \[fix\/gc-accounting-completion\]/);
 assert.match(s,/fast:\n    uses: \.\/\.github\/workflows\/rc-fast-ci.yml/);
 for(const [job,file] of Object.entries({http:'isolated-load-test.yml',security:'task15-security-http.yml',browser:'rc-2026-12-09-browser-e2e.yml',process:'rc-2026-12-09-safe-verify.yml'})){
  assert.ok(s.includes('  '+job+':\n    needs: fast\n    if: ${{ always() && !cancelled() }}\n    uses: ./.github/workflows/'+file));
  const child=read(file);
  assert.match(child,/on:\n  workflow_call:/);
  assert.doesNotMatch(child,/^    branches:.*fix\/gc-accounting-completion/m);
 }
 assert.match(read('rc-fast-ci.yml'),/^    branches:.*fix\/gc-accounting-completion/m);
 assert.match(s,/paths-ignore:\n      - '\.github\/workflows\/rc-fast-ci.yml'/);
 assert.match(read('rc-fast-ci.yml'),/group: rc-fast-\$\{\{ github.workflow \}\}-\$\{\{ github.ref \}\}/);
 const process=read('rc-2026-12-09-safe-verify.yml');
 for(const name of ['SX3','XLBV','CAN','EP'])assert.ok(process.includes('name: '+name+','));
 assert.match(process,/KTC_XLBV_WORKBOOK_ROUNDTRIP/);
});
