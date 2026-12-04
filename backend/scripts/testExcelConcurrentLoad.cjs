'use strict';
// Read-only HTTP benchmark. Local isolated backend only. Never use production credentials.
const fs = require('node:fs');
const {performance} = require('node:perf_hooks');
const {percentile} = require('./testWorkerLoad.cjs');
function origin(value) {
 const u=new URL(value);
 if(u.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.pathname!=='/'||u.search||u.hash||u.username||u.password) throw Error('Isolated localhost origin required');
 return u.origin;
}
function tokens(file){
 const entries=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!Array.isArray(entries)||entries.length<20)throw Error('20 independent test admin tokens required');
 const ids=new Set();
 return entries.slice(0,20).map(token=>{
 const p=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8'));
 if(p.role!=='admin'||!Number.isSafeInteger(Number(p.id))||Number(p.id)<=0||ids.has(Number(p.id))||!Number.isFinite(p.exp)||p.exp*1000<=Date.now())throw Error('Invalid or repeated test admin identity');
 ids.add(Number(p.id));return token;
 });
}
async function measure(base,date,selected,token){
 const t=performance.now();let status='NETWORK_ERROR',bytes=0;
 try{
 const query=new URLSearchParams({date,...(selected?{process_codes:selected}:{})});
 const r=await fetch(base+'/api/reports/export-excel/company-data?'+query,{headers:{authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)});
 status=String(r.status);const body=await r.text();bytes=Buffer.byteLength(body);
 if(r.ok){const v=JSON.parse(body);if(v.success!==true||v.data?.yearMonth!==date.slice(0,7)||!v.data?.processes||(selected?(v.data.partialProcessData!==true||Object.keys(v.data.processes).join(',')!==selected):v.data.partialProcessData===true))status='INVALID_PAYLOAD';}
 }catch(e){if(/^2/.test(status))status='INVALID_PAYLOAD';else if(e.name==='TimeoutError')status='TIMEOUT';}
 return {status,ms:performance.now()-t,bytes};
}
async function run(base,date,identities){
 const results=[];
 for(const n of [2,5,10,20]){
 for(const selected of ['MAI',null]){
 const records=await Promise.all(identities.slice(0,n).map(token=>measure(base,date,selected,token)));
 const ok=records.filter(r=>r.status==='200');
 const statuses={};for(const r of records)statuses[r.status]=(statuses[r.status]||0)+1;
 const row={concurrentUsers:n,scope:selected||'ALL',success:ok.length,errors:n-ok.length,statuses,p95Ms:percentile(records.map(r=>r.ms),.95),maxMs:Math.round(Math.max(...records.map(r=>r.ms))),meanBytes:Math.round(records.reduce((s,r)=>s+r.bytes,0)/n)};
 results.push(row);
 if(records.some(r=>['401','403','429','503','TIMEOUT','NETWORK_ERROR','INVALID_PAYLOAD'].includes(r.status))||ok.length!==n)return {kind:'isolated-http-data-only',stopped:true,results};
 }}
 return {kind:'isolated-http-data-only',stopped:false,results};
}
if(require.main===module)(async()=>{
 if(process.env.KTC_LOAD_CONFIRM!=='ISOLATED_TEST_ONLY')throw Error('Explicit isolated environment confirmation required');
 const date=process.env.KTC_EXCEL_TEST_DATE;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw Error('Invalid test date');
 const result=await run(origin(process.env.KTC_LOAD_ORIGIN||'http://127.0.0.1:19080'),date,tokens(process.env.KTC_EXCEL_ADMIN_TOKEN_FILE));
 console.log(JSON.stringify(result,null,2));if(result.stopped)process.exitCode=1;
})().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={origin,run,measure};
