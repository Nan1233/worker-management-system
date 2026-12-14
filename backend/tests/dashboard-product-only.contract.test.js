'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
function setup(allowed=true,rowsOverride){
 const calls=[],cache=new Map();
 const rows=rowsOverride||[{product_code:'ZERO',quantity:0,planned_quantity:0,ok:0,ng:0,report_count:1},{product_code:'NULL',quantity:null,unknown_worker_plan_count:1,ok:null,ng:null,report_count:1}];
 const db={promise:()=>({query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('SELECT p.id FROM processes'))return [allowed?[{id:6}]:[]];if(sql.includes('AS product_code,COUNT(CASE'))return [rows];throw Error('Unexpected KPI query');}})};
 class TtlCache{get(k){return cache.get(k)}set(k,v){cache.set(k,v)}clear(){cache.clear()}}
 const exports={};vm.runInNewContext(source,{exports,require:id=>id==='../config/db'?db:id==='../utils/cache'?{TtlCache}:id.includes('xlbvSavedSummary')?{}:id==='../services/dashboardProductSnapshot'?require('../services/dashboardProductSnapshot'):require(id),process:{env:{}}});
 async function request(query){let result,status=200;await exports.getSummary({query,user:{id:12,role:'manager'}},{setHeader(){},status(n){status=n;return this},json(v){result=v;return v}},e=>{throw e});return {status,result};}
 return {calls,request};
}
test('product-only page runs assignment and shared product query only',async()=>{
 const {calls,request}=setup();const q={from:'2026-12-01',to:'2026-12-31',process_id:'6',product_page:'1',products_only:'1'};
 const {status,result}=await request(q);assert.equal(status,200);assert.equal(calls.length,2);
 assert.deepEqual(Array.from(calls[1].params),['2026-12-01','2026-12-31',12,6,10001,0]);
 assert.match(calls[1].sql,/manager_processes/);assert.match(calls[1].sql,/r.status='approved'/);assert.match(calls[1].sql,/split_from_report_id/);
 assert.equal(result.data.product_summary[0].quantity,0);assert.equal(result.data.product_summary[1].quantity,null);assert.equal(result.data.product_summary[1].planned_quantity,null);
 assert.equal(result.data.worker_summary,undefined);assert.equal(result.data.product_page.page,1);
 await request(q);assert.equal(calls.length,4,'detailed pages bypass instance-local cache to validate the current dataset');
});
test('product-only page rejects unassigned process before product SQL',async()=>{
 const {calls,request}=setup(false);const {status}=await request({from:'2026-12-01',to:'2026-12-31',process_id:'6',product_page:'2',products_only:'1'});assert.equal(status,404);assert.equal(calls.length,1);
});

const {buildProductPage}=require('../services/dashboardProductSnapshot');
const makeRows=()=>Array.from({length:207},(_,i)=>({product_code:'P'+String(i).padStart(3,'0'),quantity:207-i,planned_quantity:null,ok:207-i,ng:0,report_count:1}));
test('snapshot token survives independent instances and rejects insert, delete, reorder and quantity changes',async()=>{
 const rows=makeRows(),scopeKey=['manager','12',6,'2026-12-01','2026-12-31'];
 const first=buildProductPage(rows,{page:1,scopeKey});
 const token=first.product_page.snapshot_token;
 const q={from:'2026-12-01',to:'2026-12-31',process_id:'6',product_page:'2',products_only:'1',product_snapshot:token};
 const second=await setup(true,rows.map(r=>({...r}))).request(q);
 assert.equal(second.status,200);assert.equal(second.result.data.product_summary.length,7);
 assert.equal(new Set([...first.product_summary,...second.result.data.product_summary].map(r=>r.product_code)).size,207);
 for(const changed of [[{...rows[0],product_code:'NEW'},...rows],rows.slice(1),[rows[1],rows[0],...rows.slice(2)],rows.map((r,i)=>i===0?{...r,quantity:999}:r)]){
  const result=await setup(true,changed).request(q);assert.equal(result.status,409);assert.equal(result.result.code,'PRODUCT_SNAPSHOT_CHANGED');assert.equal(result.result.data,undefined);
 }
});
test('snapshot resource cap and missing token fail closed',async()=>{
 const q={from:'2026-12-01',to:'2026-12-31',process_id:'6',product_page:'2',products_only:'1'};
 assert.equal((await setup().request(q)).status,400);
 const rows=Array.from({length:10001},(_,i)=>({product_code:String(i)}));
 assert.equal((await setup(true,rows).request({...q,product_page:'1'})).status,413);
});
