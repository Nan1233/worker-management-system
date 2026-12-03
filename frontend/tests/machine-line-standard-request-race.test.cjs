'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const vm=require('node:vm');
function setup(){
  const pending=[]; const patches=[]; const refs=[]; let cursor=0;
  const source=fs.readFileSync(path.join(__dirname,'../src/pages/worker/useMachineLineStandardLookup.ts'),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const mod={exports:{}};
  const dependencies={
    react:{useRef:value=>refs[cursor++]|| (refs[cursor-1]={current:value}),useCallback:fn=>fn,useLayoutEffect:fn=>fn()},
    '../../services/masterDataService':{resolveProductStandard:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))},
    '../../services/productStandardRequestCache':{getCachedResolvedProductStandard:(_p,_m,_c,load)=>load()},
    '../../utils/apiError':{getApiError:()=>({message:'Failed'})}
  };
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require:name=>{if(!dependencies[name])throw Error(name);return dependencies[name];}});
  const hook=mod.exports.useMachineLineStandardLookup({processCode:'GC',processId:1,workDate:'2026-12-03',updateMachineLine:(index,patch)=>patches.push({index,...patch})});
  const resolve=(i,output)=>pending[i].resolve({resolved_output_per_hour:output,standard_time_seconds:12,standard_source:'MACHINE'});
  return {...hook,patches,pending,resolve};
}
test('shrinking machine rows retains requests for remaining rows',async()=>{
  const h=setup();
  const requests=[0,1,2,3].map(i=>h.refreshMachineLineStandard(i,'M'+i,'P'));
  h.invalidateMachineLineStandardRequests(2);
  for(let i=0;i<4;i++)h.resolve(i,100+i);
  await Promise.all(requests);
  assert.deepEqual(h.patches.filter(p=>p.standardLoading===false).map(p=>[p.index,p.standardOutputPerHour]),[[0,100],[1,101]]);
});
test('re-added row rejects response from removed row even when old request finishes last',async()=>{
  const h=setup();
  const old=h.refreshMachineLineStandard(2,'M3','OLD');
  h.invalidateMachineLineStandardRequests(2);
  const fresh=h.refreshMachineLineStandard(2,'M3','NEW');
  h.resolve(1,200); await fresh;
  h.resolve(0,100); await old;
  assert.deepEqual(h.patches.filter(p=>p.standardLoading===false).map(p=>p.standardOutputPerHour),[200]);
});
test('global reset rejects stale successful and failed requests',async()=>{
  const h=setup();
  const a=h.refreshMachineLineStandard(0,'M1','A');
  const b=h.refreshMachineLineStandard(1,'M2','B');
  h.invalidateMachineLineStandardRequests();
  h.resolve(0,100); h.pending[1].reject(Error('old'));
  await Promise.all([a,b]);
  assert.equal(h.patches.filter(p=>p.standardLoading===false).length,0);
});
test('newer selection wins when responses arrive out of order',async()=>{
  const h=setup();
  const old=h.refreshMachineLineStandard(0,'M1','A');
  const fresh=h.refreshMachineLineStandard(0,'M1','B');
  h.resolve(1,200); await fresh;
  h.resolve(0,100); await old;
  assert.deepEqual(h.patches.filter(p=>p.standardLoading===false).map(p=>p.standardOutputPerHour),[200]);
});
