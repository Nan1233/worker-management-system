'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
function setup(allowed=true){
 const calls=[],cache=new Map();
 const rows=[{product_code:'ZERO',quantity:0,planned_quantity:0,ok:0,ng:0,report_count:1},{product_code:'NULL',quantity:null,unknown_worker_plan_count:1,ok:null,ng:null,report_count:1}];
 const db={promise:()=>({query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('SELECT p.id FROM processes'))return [allowed?[{id:6}]:[]];if(sql.includes('AS product_code,COUNT(CASE'))return [rows];throw Error('Unexpected KPI query');}})};
 class TtlCache{get(k){return cache.get(k)}set(k,v){cache.set(k,v)}clear(){cache.clear()}}
 const exports={};vm.runInNewContext(source,{exports,require:id=>id==='../config/db'?db:id==='../utils/cache'?{TtlCache}:id.includes('xlbvSavedSummary')?{}:require(id),process:{env:{}}});
 async function request(query){let result,status=200;await exports.getSummary({query,user:{id:12,role:'manager'}},{setHeader(){},status(n){status=n;return this},json(v){result=v;return v}},e=>{throw e});return {status,result};}
 return {calls,request};
}
test('product-only page runs assignment and shared product query only',async()=>{
 const {calls,request}=setup();const q={from:'2026-12-01',to:'2026-12-31',process_id:'6',product_page:'2',products_only:'1'};
 const {status,result}=await request(q);assert.equal(status,200);assert.equal(calls.length,2);
 assert.deepEqual(Array.from(calls[1].params),['2026-12-01','2026-12-31',12,6,201,200]);
 assert.match(calls[1].sql,/manager_processes/);assert.match(calls[1].sql,/r.status='approved'/);assert.match(calls[1].sql,/split_from_report_id/);
 assert.equal(result.data.product_summary[0].quantity,0);assert.equal(result.data.product_summary[1].quantity,null);assert.equal(result.data.product_summary[1].planned_quantity,null);
 assert.equal(result.data.worker_summary,undefined);assert.equal(result.data.product_page.page,2);
 await request(q);assert.equal(calls.length,3,'cache hit still rechecks assignment');
});
test('product-only page rejects unassigned process before product SQL',async()=>{
 const {calls,request}=setup(false);const {status}=await request({from:'2026-12-01',to:'2026-12-31',process_id:'6',product_page:'2',products_only:'1'});assert.equal(status,404);assert.equal(calls.length,1);
});
