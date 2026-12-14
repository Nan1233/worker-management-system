const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),Module=require('node:module');
const file=path.join(__dirname,'../src/pages/management/dashboardRequestGate.ts');
const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
const {createDashboardRequestGate}=m.exports;
// Execute the actual component load callback with injected React state setters
// and a transport deliberately ignoring cancellation.
const component=fs.readFileSync(path.join(__dirname,'../src/pages/management/ProcessTrackingDetail.tsx'),'utf8');
const start=component.indexOf(' const load=useCallback(async()=>{');
const end=component.indexOf('\n useEffect(',start);
assert.ok(start>=0&&end>start);
const compiled=ts.transpileModule(component.slice(start,end)+'\nreturn load;',{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const makeLoad=new Function('useCallback','requestGate','api','applied','processId','setLoading','setError','setSummary','setPage',compiled);
function fixture(){
 const gate=createDashboardRequestGate(),pending=[],state={summary:null,loading:false,error:'',page:3};
 const api={get:(url,options)=>new Promise((resolve,reject)=>pending.push({options,resolve,reject}))};
 const build=(from)=>makeLoad(fn=>fn,gate,api,{from,to:from},'6',v=>state.loading=v,v=>state.error=v,v=>state.summary=v,v=>state.page=v);
 const response=(code,more=false,page=1,total=more?3:page,token='snapshot')=>({data:{data:{processes:[{id:6}],product_summary:[{product_code:code}],product_page:{page,page_size:200,has_more:more,total_count:total,snapshot_token:token}}}});
 return {gate,pending,state,build,response};
}
test('old response completing after new filter cannot overwrite any state or fetch further pages',async()=>{
 const {pending,state,build,response}=fixture();
 const old=build('2026-11-01')(),latest=build('2026-12-01')();
 assert.equal(pending[0].options.signal.aborted,true);
 pending[1].resolve(response('NEW'));await latest;
 state.page=2;
 pending[0].resolve(response('OLD',true));await old;
 assert.equal(pending.length,2);assert.equal(state.summary.product_summary[0].product_code,'NEW');
 assert.deepEqual([state.loading,state.error,state.page],[false,'',2]);
});
test('old paginated request rejection cannot clear current summary or loading',async()=>{
 const {pending,state,build,response}=fixture();
 const old=build('2026-11-01')();
 pending[0].resolve(response('OLD',true));await Promise.resolve();
 assert.equal(pending[1].options.params.product_page,2);
 assert.equal(pending[1].options.params.products_only,'1');
 assert.equal(pending[0].options.params.products_only,undefined);
 const latest=build('2026-12-01')();
 assert.equal(pending[1].options.signal.aborted,true);
 pending[1].reject(new Error('stale error'));await old;
 assert.equal(state.loading,true);assert.equal(state.error,'');assert.equal(state.page,3);
 pending[2].resolve(response('NEW'));await latest;
 assert.equal(state.summary.product_summary[0].product_code,'NEW');assert.equal(state.loading,false);
});
test('cleanup cancels an in-flight load and prevents subsequent writes',async()=>{
 const {gate,pending,state,build,response}=fixture();
 const load=build('2026-12-01')();gate.cancel();
 pending[0].resolve(response('STALE',true));await load;
 assert.equal(pending.length,1);assert.equal(state.summary,null);assert.equal(state.page,3);
 assert.equal(pending[0].options.signal.aborted,true);
});

test('three product pages require only one KPI summary request',async()=>{
 const {pending,state,build,response}=fixture();
 const load=build('2026-12-01')();
 pending[0].resolve(response('A',true));await Promise.resolve();
 pending[1].resolve(response('B',true,2,3));await Promise.resolve();
 pending[2].resolve(response('C',false,3,3));await load;
 assert.equal(pending.filter(p=>p.options.params.products_only!=='1').length,1);
 assert.deepEqual(pending.map(p=>p.options.params.product_page),[1,2,3]);
 assert.deepEqual(state.summary.product_summary.map(p=>p.product_code),['A','B','C']);
});

test('changed snapshot never commits partial products or enables export',async()=>{
 const {pending,state,build,response}=fixture();
 const load=build('2026-12-01')();
 pending[0].resolve(response('A',true,1,2));await Promise.resolve();
 assert.equal(pending[1].options.params.product_snapshot,'snapshot');
 pending[1].resolve(response('B',false,2,2,'changed'));await load;
 assert.equal(state.summary,null);assert.notEqual(state.error,'');assert.equal(state.loading,false);
});
