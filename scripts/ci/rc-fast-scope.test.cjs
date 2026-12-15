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


test('full dependency archive is exact, scoped, and preserves per-area cold fallback',()=>{
 const fs=require('node:fs');const path=require('node:path');
 const workflow=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/rc-fast-ci.yml'),'utf8');
 const full=workflow.slice(workflow.indexOf('id: installed-full'),workflow.indexOf('id: installed-backend'));
 for(const area of ['backend','frontend','desktop']){
  assert.ok(full.includes("steps.scope.outputs."+area+" == 'true'"));
  for(const name of ['package-lock.json','package.json','.npmrc'])assert.ok(full.includes(area+'/'+name));
  assert.ok(full.includes(area+'/node_modules'));
  assert.ok(workflow.includes("id: installed-"+area+"\n        if: "+("matrix.lane == 'core' && ")+"steps.scope.outputs."+area+" == 'true' && steps.installed-full.outputs.cache-hit != 'true'"));
  assert.ok(workflow.includes("steps.installed-full.outputs.cache-hit == 'true' || steps.installed-"+area+".outputs.cache-hit == 'true'"));
 }
 assert.ok(full.includes('steps.runtime.outputs.node'));assert.ok(full.includes('steps.runtime.outputs.npm'));assert.ok(full.includes('runner.arch'));assert.ok(full.includes('runner.os'));assert.ok(full.includes("'.npmrc'"));
 assert.ok(!full.includes('restore-keys:'));
 assert.ok(workflow.includes("key: ${{ steps.installed-full.outputs.cache-primary-key }}"));
 const script=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 assert.ok(script.includes('node_modules/.package-lock.json'));assert.ok(script.includes('npm ci --ignore-scripts --no-audit --no-fund --prefer-offline'));
});


test('FAST preserves equal lane scheduling, test scope and all acceptance triggers',()=>{
 const fs=require('node:fs');const path=require('node:path');
 const script=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 assert.match(script,/backend\(\) \{ \(cd backend; node --v8-pool-size=1 --test --test-concurrency=1 /);
 assert.match(script,/frontend_unit\(\) \{ \(cd frontend; node --v8-pool-size=1 --test --test-concurrency=1 /);
 assert.match(script,/frontend_typecheck\(\) \{ \(cd frontend; node --v8-pool-size=1 node_modules\/typescript\/bin\/tsc -b --pretty false/);
 assert.match(script,/desktop\(\) \{ \(cd desktop; node --v8-pool-size=1 --test --test-concurrency=1 /);
 assert.match(script,/frontend_lint\(\) \{ \(cd frontend; TIMING=1 \/usr\/bin\/time .* node node_modules\/eslint\/bin\/eslint.js \. --concurrency off/);
 assert.ok(script.includes('start frontend-unit frontend_unit'));
 assert.ok(script.includes('start frontend-typecheck frontend_typecheck'));
 assert.ok(script.includes('start frontend-lint frontend_lint'));
 assert.ok(script.includes('wait "${pids[i]}" || rc=$?'));
 for(const workflow of ['isolated-load-test.yml','task15-security-http.yml','rc-2026-12-09-browser-e2e.yml']){
  const yaml=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows',workflow),'utf8');
  assert.ok(yaml.includes("- 'scripts/ci/rc-fast-feedback.sh'"));
  assert.equal(legacyMatches(workflow,['scripts/ci/rc-fast-feedback.sh']),false);
 }
 assert.deepEqual(classify(['scripts/ci/rc-fast-feedback.sh'],ref),full);
});


test('warm runner uses verified tool-cache runtime identity without a separate runtime step',()=>{
 const fs=require('node:fs');const path=require('node:path');
 const w=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/rc-fast-ci.yml'),'utf8');
 assert.ok(w.includes('export PATH="$bin:$PATH"'));
 assert.ok(w.includes("id: runtime\n        if: steps.scope.outputs.node_ready != 'true'"));
 assert.ok(w.includes('steps.scope.outputs.node || steps.runtime.outputs.node'));
 assert.ok(w.includes('steps.scope.outputs.npm || steps.runtime.outputs.npm'));
});


test('single lint worker retains full scope and competing lanes limit background workers',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const script=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 const lint=script.split('\n').find(l=>l.startsWith('frontend_lint()'));
 assert.ok(!lint.includes('--max-semi-space-size'));assert.ok(!lint.includes('--max-old-space-size'));assert.ok(!lint.includes('--v8-pool-size'));for(const name of ['backend','frontend_unit','frontend_typecheck','desktop'])assert.ok(script.split('\n').find(l=>l.startsWith(name+'()')).includes('node --v8-pool-size=1 '));
 assert.ok(lint.includes('FAST_LINT_RESOURCE wall=%e user=%U sys=%S max_rss_kib=%M'));
 assert.ok(lint.includes('eslint.js . --concurrency off'));
 assert.ok(!lint.includes('--cache'));
 assert.ok(!script.includes('FAST_BACKEND_DONE_FILE'));
 assert.ok(script.includes('start frontend-unit frontend_unit'));
});

 test('official timing uses completed workflow API timestamps, not log or script duration',()=>{
 const {measure}=require('./fast-run-timing.cjs');const d=n=>new Date(n*1000).toISOString();
 const run={status:'completed',conclusion:'success',id:1,head_sha:'sha',created_at:d(0),run_started_at:d(5),updated_at:d(41)};
 const jobs=[{status:'completed',started_at:d(7),completed_at:d(39)}];
 const result=measure(run,jobs);assert.equal(result.workflowEndToEndMs,36000);assert.equal(result.includingQueueMs,41000);assert.equal(result.jobSpanMs,32000);
 assert.throws(()=>measure({...run,status:'in_progress'},jobs));assert.throws(()=>measure({...run,updated_at:undefined},jobs));
 });

 test('warm setup keeps exact cache identity and all scope contracts run in joined lanes',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const w=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/rc-fast-ci.yml'),'utf8');
 const s=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 assert.ok(w.includes("const cli=fs.realpathSync(process.argv[2])"));
 assert.ok(w.includes("pkg.name==='npm' && path.basename(cli)==='npm-cli.js'"));
 assert.ok(w.includes("execFileSync(process.argv[2],['--version']"));
 assert.ok(w.includes('installed-full-v2-desktop-prod-'));
 assert.ok(!w.includes('node --test scripts/ci/rc-fast-scope.test.cjs scripts/ci/task16d-coordination.test.cjs'));
 assert.match(s,/start scope-contracts node --test scripts\/ci\/rc-fast-scope.test.cjs scripts\/ci\/task16d-coordination.test.cjs\njoin_all/);
 });

 test('FAST workflow shell blocks parse with bash -n, including heredoc terminators',()=>{
 const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
 const yaml=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/rc-fast-ci.yml'),'utf8');
 const lines=yaml.split('\n');let count=0;
 for(let i=0;i<lines.length;i++){
  if(!/^        run: \|$/.test(lines[i]))continue;
  const block=[];for(let j=i+1;j<lines.length;j++){
   if(lines[j].trim()&&!lines[j].startsWith('          '))break;
   block.push(lines[j].slice(10));
  }
  const result=spawnSync('bash',['-n'],{input:block.join('\n')+'\n',encoding:'utf8'});
  assert.equal(result.error,undefined);assert.equal(result.status,0,result.stderr);
  count++;
 }
 assert.equal(count,3,'all multiline shell blocks must be parsed');
 const broken=spawnSync('bash',['-n'],{input:"if true; then\ncat <<'NODE'\nhello\n  NODE\nfi\n",encoding:'utf8'});
 assert.notEqual(broken.status,0,'regression must detect indented heredoc terminator');
 console.log('TASK16_FAST_BASH_SYNTAX_PASS');
 });

 test('file profiling sums all rule passes without hiding lint diagnostics or changing scope',()=>{
 const {summarize}=require('./fast-eslint-profile.cjs');const path=require('node:path'),fs=require('node:fs');
 const cwd=process.cwd();const make=(file,values)=>({filePath:path.join(cwd,file),stats:{times:{passes:values.map(total=>({rules:{'react-hooks/static-components':{total},other:{total:999}}}))}}});
 const report=summarize([make('a.tsx',[3,4]),make('b.tsx',[9]),{filePath:path.join(cwd,'ignored.js')}],cwd);
 assert.equal(report.lintedFiles,3);assert.equal(report.observedFiles,2);assert.equal(report.totalRuleMs,16);assert.deepEqual(report.files,[{file:'b.tsx',ruleMs:9},{file:'a.tsx',ruleMs:7}]);
 const script=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 assert.ok(script.includes('eslint.js . --concurrency off --stats --format ../scripts/ci/fast-eslint-profile.cjs'));
 const source=fs.readFileSync(path.resolve(__dirname,'fast-eslint-profile.cjs'),'utf8');assert.ok(source.includes("loadFormatter('stylish')"));assert.ok(source.includes('stylish.format(results)'));
 });

test('FAST desktop production-only cache is isolated from full installs, with exact fallback and unchanged lanes',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const w=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/rc-fast-ci.yml'),'utf8');
 const s=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 assert.ok(w.includes('installed-full-v2-desktop-prod-'));
 assert.ok(w.includes('installed-v2-desktop-prod-'));
 assert.equal((w.match(/key: installed-v1-/g)||[]).length,2);
 assert.ok(!w.includes('restore-keys:'));
 assert.ok(s.includes('npm ci --ignore-scripts --no-audit --no-fund --prefer-offline --omit=dev'));
 assert.equal((s.match(/--omit=dev/g)||[]).length,1);
 assert.ok(s.includes('[[ "$area" != desktop ]] || node ../scripts/ci/fast-dependency-audit.cjs --check-desktop'));
 assert.ok(s.includes('node ../scripts/ci/fast-dependency-audit.cjs --check-desktop || exit $?'));
 const audit=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/task16-dependency-cache-audit.yml'),'utf8');
 assert.ok(audit.includes('installed-full-v1-'));
 assert.ok(audit.includes('FAST_DEPENDENCY_ARCHIVE_BYTES'));
 assert.ok(!audit.includes('actions/cache/save'));
});
test('desktop cache guard rejects missing, wrong-version, wrong-integrity or dev-only dependencies and audit avoids nested double-counting',()=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const {checkDesktop,inspectArea}=require('./fast-dependency-audit.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'fast-cache-')),dir=path.join(root,'desktop');
 const prod={version:'1.0.0',integrity:'sha512-example',resolved:'https://example.invalid/pkg.tgz'};
 const dev={version:'2.0.0',dev:true};
 const lock={'':{dependencies:{a:'1.0.0'}},'node_modules/a':prod,'node_modules/a/node_modules/b':prod,'node_modules/dev':dev};
 const installed={'node_modules/a':prod,'node_modules/a/node_modules/b':prod};
 const put=(file,content)=>{const target=path.join(dir,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,content);};
 const meta=value=>put('node_modules/.package-lock.json',JSON.stringify({packages:value}));
 try{
  put('package-lock.json',JSON.stringify({packages:lock}));
  put('node_modules/a/package.json','{}');put('node_modules/a/data','abc');
  put('node_modules/a/node_modules/b/package.json','{}');put('node_modules/a/node_modules/b/data','1234');
  meta(installed);assert.doesNotThrow(()=>checkDesktop(dir));
  const report=inspectArea(root,'desktop');
  assert.equal(report.packageBytes,11);assert.equal(report.packageCount,2);assert.equal(report.devOnlyBytes,0);
  meta({'node_modules/a':prod});assert.throws(()=>checkDesktop(dir),/Missing desktop production dependency/);
  meta({...installed,'node_modules/a':{...prod,version:'9'}});assert.throws(()=>checkDesktop(dir),/Unexpected desktop dependency/);
  meta({...installed,'node_modules/a':{...prod,integrity:'wrong'}});assert.throws(()=>checkDesktop(dir),/Unexpected desktop dependency/);
  meta({...installed,'node_modules/dev':dev});assert.throws(()=>checkDesktop(dir),/Unexpected desktop dependency/);
  meta(installed);put('node_modules/dev/package.json','{}');assert.throws(()=>checkDesktop(dir),/Dev-only package present/);
  fs.rmSync(path.join(dir,'node_modules/dev'),{recursive:true});fs.unlinkSync(path.join(dir,'node_modules/a/package.json'));assert.throws(()=>checkDesktop(dir),/Missing desktop package/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
 console.log('TASK16_FAST_DEPENDENCY_POLICY_PASS');
});

test('FAST two sibling lanes require all results, preserve exact V2 cache and never cache test results',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const w=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/rc-fast-ci.yml'),'utf8');
 const s=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 const reg=fs.readFileSync(path.resolve(__dirname,'../../docs/FAST_OPTIMIZATION_REGISTER.md'),'utf8');
 assert.ok(reg.includes('Mandatory continuation policy'));assert.ok(reg.includes('49250202019'));
 assert.match(w,/strategy:\n      fail-fast: false\n      matrix:\n        lane: \[core, lint\]/);
 assert.ok(!w.includes('continue-on-error'));assert.ok(!w.includes('needs:'));
 assert.ok(w.includes('FAST_LANE: ${{ matrix.lane }}'));
 for(const id of ['installed-full','installed-backend','installed-desktop','installed-frontend'])assert.ok(w.includes("id: "+id+"\n        if: matrix.lane == 'core' && "));
 assert.ok(w.includes("id: installed-lint\n        if: matrix.lane == 'lint' && steps.scope.outputs.frontend == 'true'"));
 assert.equal((w.match(/if: success\(\) && matrix\.lane == 'core'/g)||[]).length,4);
 assert.ok(w.includes('installed-full-v2-desktop-prod-'));assert.ok(!w.includes('restore-keys:'));
 assert.match(s,/case "\$\{FAST_LANE:-all\}" in\n  lint\)[\s\S]*?fast-lint-dependencies\.cjs check[\s\S]*?start frontend-lint frontend_lint[\s\S]*?join_all[\s\S]*?exit 0\n    ;;\n  core\|all\) ;;/);
 assert.ok(s.includes('if [[ "${FAST_LANE:-all}" == all ]]; then start frontend-lint frontend_lint; fi'));
 assert.ok(s.includes('start frontend-typecheck frontend_typecheck'));assert.ok(s.includes('start frontend-unit frontend_unit'));
 assert.ok(s.includes('start backend backend_lane'));assert.ok(s.includes('start desktop desktop_lane'));
 assert.ok(s.includes('start scope-contracts node --test scripts/ci/rc-fast-scope.test.cjs scripts/ci/task16d-coordination.test.cjs'));
 console.log('TASK16_FAST_SIBLING_LANES_PASS');
});

test('lint-only archive preserves lockfile closure, required peers, nested resolution, exact cache separation and cold parity',()=>{
 const fs=require('node:fs'),path=require('node:path'),{closure,resolve,roots}=require('./fast-lint-dependencies.cjs');
 const lock=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../frontend/package-lock.json'),'utf8')).packages;
 const keep=closure(lock);
 for(const root of roots)assert.ok(keep.has('node_modules/'+root));
 for(const name of ['vite','playwright','@capacitor/cli','@rolldown/binding-linux-x64-gnu'])assert.ok(!keep.has('node_modules/'+name));
 const nested={'node_modules/a':{},'node_modules/a/node_modules/b':{},'node_modules/b':{}};
 assert.equal(resolve(nested,'node_modules/a','b'),'node_modules/a/node_modules/b');
 assert.equal(resolve(nested,'node_modules/a/node_modules/b','b'),'node_modules/a/node_modules/b');
 const broken={...lock,'node_modules/eslint':{...lock['node_modules/eslint'],dependencies:{missing:'1'}}};
 assert.throws(()=>closure(broken),/Unresolved lint dependency/);
 const w=fs.readFileSync(path.resolve(__dirname,'../../.github/workflows/rc-fast-ci.yml'),'utf8'),s=fs.readFileSync(path.resolve(__dirname,'rc-fast-feedback.sh'),'utf8');
 assert.ok(w.includes('installed-lint-v1-'));assert.ok(w.includes('frontend/eslint.config.js'));assert.ok(w.includes('scripts/ci/fast-lint-dependencies.cjs'));
 assert.ok(s.includes('cmp "$RUNNER_TEMP/fast-lint-full.json" "$RUNNER_TEMP/fast-lint-only.json"'));
 assert.ok(s.includes('FAST_LINT_FULL_PARITY_PASS'));assert.ok(w.includes('FAST_RUNTIME_SCOPE_MS'));
 assert.ok(!w.includes('restore-keys:'));
 console.log('TASK16_FAST_LINT_CLOSURE_CONTRACT_PASS');
});
