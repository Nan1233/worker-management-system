'use strict';
// Synthetic-only write burst. Never target a remote API or production DB.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {loadTokens}=require('../../backend/scripts/testWorkerLoad.cjs');
const mysql=require('../../backend/node_modules/mysql2/promise');
const origin='http://127.0.0.1:19080';
const out='validation-artifacts/worker-write-burst.json';
const evidence={scenario:'400 simultaneous DO report submissions',environment:'disposable local MySQL',maxBudgetMs:3000,users:400,pass:false};
function save(){fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(evidence,null,2));}
async function submit(token,payload){
 const start=performance.now();let status='NETWORK_ERROR',code=null,id=null;
 try{
  const r=await fetch(origin+'/api/production-temp',{method:'POST',redirect:'error',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});
  status=String(r.status);const b=await r.json();code=typeof b.code==='string'?b.code:null;
  if(r.status===201&&b.success===true&&!b.duplicate&&Number(b.id)>0)id=Number(b.id);
  else if(r.status===201)status='INVALID_PAYLOAD';
 }catch(e){status=e.name==='TimeoutError'?'TIMEOUT':'NETWORK_OR_PAYLOAD';}
 return {status,code,id,ms:Math.ceil(performance.now()-start)};
}
async function main(){
 if(process.env.KTC_RUNTIME_ENV_CLASS!=='STAGING'||process.env.KTC_LOAD_CONFIRM!=='ISOLATED_TEST_ONLY'||process.env.KTC_LOAD_ORIGIN!==origin||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_NAME!=='worker_management_staging_local')throw Error('Unsafe environment');
 const dir=process.argv[2];if(!dir)throw Error('Private fixture required');
 const fixture=JSON.parse(fs.readFileSync(path.join(dir,'fixture.json')));
 const workers=fixture.workers; if(workers.length!==400)throw Error('Expected 400 synthetic workers');
 const tokens=loadTokens(path.join(dir,'workers.json'),400);
 const db=await mysql.createConnection({host:'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});
 try{
  const [[marker]]=await db.query("SELECT DATABASE() AS db, (SELECT purpose FROM ktc_integration_marker WHERE id=1) AS purpose");
  if(marker.db!=='worker_management_staging_local'||marker.purpose!=='DISPOSABLE_SYNTHETIC_TEST_ONLY')throw Error('Isolation marker missing');
  const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='DO'");
  if(!Number.isInteger(Number(proc?.id))||Number(proc.id)<=0)throw Error('Synthetic DO fixture missing');
  const doProcessId=Number(proc.id);
  const [identities]=await db.query("SELECT w.id,w.user_id,w.worker_code FROM workers w JOIN users u ON u.id=w.user_id WHERE u.username LIKE 'synthetic_load_%' AND u.role='worker'");
  const byId=new Map(identities.map(w=>[Number(w.id),w]));
  for(let i=0;i<400;i++){const w=workers[i],identity=byId.get(Number(w.workerId)),jwt=JSON.parse(Buffer.from(tokens[i].split('.')[1],'base64url').toString('utf8'));if(!identity||Number(jwt.id)!==Number(identity.user_id)||String(identity.worker_code)!==String(w.username))throw Error('Synthetic token identity mismatch');}
  const product='SYNTHETIC_WRITE_DO';
  await db.execute("INSERT INTO product_standards(process_id,work_type,product_code,standard_output) VALUES(?,'',?,100)",[doProcessId,product]);
  for(const w of workers)await db.execute('INSERT IGNORE INTO worker_processes(worker_id,process_id) VALUES(?,?)',[w.workerId,doProcessId]);
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const tag='KTC_WRITE_'+crypto.randomUUID();
  function payload(shift){return {process_id:doProcessId,work_date:date,shift,operation_type:'NORMAL',operation_mode:'MANUAL',machine_no:'',product_name:product,training_percent:100,total_time:1,deduction_time:0,actual_time:1,standard_output:100,actual_output:10,tt_ok:10,tt_ng:0,defects:[],deductions:[],client_request_id:crypto.randomUUID(),note:tag};}
  // Preflight validates the whole authenticated submission path before any parallel load.
  const pre=await submit(tokens[0],payload('D'));evidence.preflight={status:pre.status,code:pre.code,ms:pre.ms};save();
  if(!pre.id)throw Error('Valid submission preflight failed; burst not executed');
  const payloads=workers.map(()=>payload('C'));
  const telemetry=require('./burst-telemetry.cjs');
  const cpu=require('./backend-cpu-profile.cjs');
  const mode=process.env.KTC_CPU_MODE||'official';
  evidence.measurement=mode;
  await cpu.signal('started');
  const before=mode==='control'?null:telemetry.snapshot();
  const cpuBefore=cpu.snapshot();
  const start=performance.now();
  const results=await Promise.all(tokens.map((t,i)=>submit(t,payloads[i])));
  evidence.wallMs=Math.ceil(performance.now()-start);
  const cpuAfter=cpu.snapshot();
  const after=mode==='control'?null:telemetry.snapshot();
  await cpu.signal('stopped');
  evidence.processCpu=cpu.delta(cpuBefore,cpuAfter);
  if(before)fs.writeFileSync('validation-artifacts/burst-window.json',JSON.stringify({before,after}));
  const sorted=results.map(r=>r.ms).sort((a,b)=>a-b);
  const pct=p=>sorted[Math.ceil(sorted.length*p)-1];
  evidence.requests=results.length;evidence.concurrentWorkers=tokens.length;evidence.poolSize=Number(process.env.DB_CONNECTION_LIMIT);evidence.minMs=sorted[0];evidence.p50Ms=pct(.5);evidence.requestsPerSec=results.length/(evidence.wallMs/1000);evidence.maxMs=sorted.at(-1);evidence.p95Ms=pct(.95);evidence.p99Ms=pct(.99);evidence.avgMs=Math.round(sorted.reduce((a,b)=>a+b,0)/sorted.length);
  evidence.successes=results.filter(r=>r.id).length;evidence.failures=400-evidence.successes;evidence.timeouts=results.filter(r=>r.status==='TIMEOUT').length;evidence.errorRate=evidence.failures/400;
  evidence.statuses={};for(const r of results){const k=r.status+(r.code?':'+r.code:'');evidence.statuses[k]=(evidence.statuses[k]||0)+1;}
  save();
  const [rows]=await db.query("SELECT id,worker_id,client_request_id,tt_ok,tt_ng,process_id,status FROM production_reports_temp WHERE note=? AND shift='C'",[tag]);
  const counts=new Map();for(const row of rows)counts.set(row.client_request_id,(counts.get(row.client_request_id)||0)+1);
  const expected=new Set(payloads.map(p=>p.client_request_id));
  evidence.persisted=rows.length;evidence.missing=payloads.filter(p=>!counts.has(p.client_request_id)).length;evidence.duplicates=rows.length-counts.size;evidence.unexpected=rows.filter(r=>!expected.has(r.client_request_id)).length;
  const byRequest=new Map(rows.map(r=>[r.client_request_id,r]));
  evidence.mismatches=payloads.filter((p,i)=>{const r=byRequest.get(p.client_request_id);return !r||Number(r.worker_id)!==Number(workers[i].workerId)||Number(r.id)!==results[i].id||Number(r.tt_ok)!==10||Number(r.tt_ng)!==0||Number(r.process_id)!==doProcessId||r.status!=='pending';}).length;
  evidence.pass=evidence.poolSize===20&&evidence.successes===400&&evidence.persisted===400&&evidence.missing===0&&evidence.duplicates===0&&evidence.unexpected===0&&evidence.mismatches===0&&evidence.timeouts===0&&evidence.maxMs<=evidence.maxBudgetMs;
 }finally{await db.end();}
}
main().catch(e=>{evidence.blocker=String(e.code||e.message).slice(0,180);}).finally(()=>{save();console.log(JSON.stringify(evidence,null,2));if(!evidence.pass && (evidence.measurement==='official'||!evidence.measurement||evidence.blocker||evidence.successes!==400||evidence.persisted!==400||evidence.missing!==0||evidence.duplicates!==0||evidence.unexpected!==0||evidence.mismatches!==0||evidence.timeouts!==0||evidence.poolSize!==20))process.exitCode=1;});
