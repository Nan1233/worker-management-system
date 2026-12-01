'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
// Load the route with mocks so tests never connect to a real database.
const Module = require('node:module');
const path = require('node:path');
const target = require.resolve('../routes/mcpReadOnlyRoutes');
const original = Module._load;
const registrations = [];
const router = {use(...args){registrations.push(['use',...args]);return this;},get(...args){registrations.push(['get',...args]);return this;},post(...args){registrations.push(['post',...args]);return this;}};
const passthrough = (_req,_res,next)=>next();
try {
  Module._load = function(request,parent,...rest){
    if(parent?.filename===target){
      if(request==='express')return {Router:()=>router};
      if(request==='../config/db')return {promise(){throw Error('No live database in tests');}};
      if(request==='../middleware/authMiddleware')return passthrough;
      if(request==='../middleware/permissionMiddleware')return ()=>passthrough;
      if(request==='../middleware/rateLimiters')return {expensiveUserLimiter:passthrough};
    }
    return original.call(this,request,parent,...rest);
  };
  require(target);
} finally {Module._load=original;}
const runTool=router.runTool;
test('summary uses fixed parameterized SELECT only',async()=>{
  const out=await runTool('summarize_pending_reports',{date:'2026-11-30',process:'DO'},async(sql,params)=>{
    assert.match(sql,/^SELECT /);assert.match(sql,/status='pending'/);
    assert.deepEqual(params,['2026-11-30','DO']);return [[{shift:'A',reports:39}]];
  });
  assert.deepEqual(out,{rows:[{shift:'A',reports:39}]});
});
test('list is paginated with stable id cursor and bounded size',async()=>{
  const out=await runTool('list_pending_reports',{date:'2026-11-30',process:'MAI',after_id:100},async(sql,params)=>{
    assert.match(sql,/ORDER BY r.id LIMIT 101$/);
    assert.deepEqual(params,['2026-11-30','MAI',100]);
    return [Array.from({length:101},(_,i)=>({id:101+i}))];
  });
  assert.equal(out.rows.length,100);assert.equal(out.next_after_id,200);
});
test('invalid dates, processes, injected arguments, cursors and unknown tools never query DB',async()=>{
  let count=0;
  const query=async()=>{count++;return [[]];};
  const base={date:'2026-11-30',process:'DO'};
  for(const [name,args] of [
    ['list_pending_reports',{...base,date:'2026-02-30'}],
    ['list_pending_reports',{...base,process:"DO' OR 1=1"}],
    ['list_pending_reports',{...base,sql:'DELETE FROM users'}],
    ['list_pending_reports',{...base,after_id:-1}],
    ['list_pending_reports',{...base,after_id:'1'}],
    ['summarize_pending_reports',{...base,after_id:1}],
    ['execute_sql',base]
  ]) await assert.rejects(()=>runTool(name,args,query));
  assert.equal(count,0);
});
test('route is disabled by default and cross-origin requests are denied in internal test mode',()=>{
  const old=process.env.KTC_MCP_INTERNAL_TEST_ENABLED;
  const gate=registrations[0][1];
  function call(origin){
    let status=0,nextCalled=false;
    gate({headers:{origin}},{set(){return this;},status(n){status=n;return this;},end(){}},()=>{nextCalled=true;});
    return {status,nextCalled};
  }
  try {
    delete process.env.KTC_MCP_INTERNAL_TEST_ENABLED;
    assert.deepEqual(call(),{status:404,nextCalled:false});
    process.env.KTC_MCP_INTERNAL_TEST_ENABLED='true';
    assert.deepEqual(call('https://untrusted.example'),{status:403,nextCalled:false});
    assert.deepEqual(call(),{status:0,nextCalled:true});
  } finally {if(old===undefined)delete process.env.KTC_MCP_INTERNAL_TEST_ENABLED;else process.env.KTC_MCP_INTERNAL_TEST_ENABLED=old;}
});
