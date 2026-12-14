'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const mysql=require('../../backend/node_modules/mysql2/promise');
const {loadTokens}=require('../../backend/scripts/testWorkerLoad.cjs');
const origin='http://127.0.0.1:19080';
async function main(){
 assert.equal(process.env.KTC_LOAD_ORIGIN,origin);
 assert.equal(process.env.KTC_LOAD_CONFIRM,'ISOLATED_TEST_ONLY');
 assert.equal(process.env.KTC_RUNTIME_ENV_CLASS,'STAGING');
 assert.equal(process.env.DB_HOST,'127.0.0.1');
 assert.equal(process.env.DB_NAME,'worker_management_staging_local');
 const dir=process.argv[2],out=process.argv[3];
 const fixture=JSON.parse(fs.readFileSync(path.join(dir,'fixture.json')));
 const tokens=loadTokens(path.join(dir,'workers.json'),400);
 const db=await mysql.createConnection({host:'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});
 try{
 const [[marker]]=await db.query('SELECT purpose FROM ktc_integration_marker WHERE id=1');
 assert.equal(marker.purpose,'DISPOSABLE_SYNTHETIC_TEST_ONLY');
 const worker=fixture.workers[0];
 const jwt=JSON.parse(Buffer.from(tokens[0].split('.')[1],'base64url'));
 assert.equal(Number(jwt.id),Number(worker.userId));
 const [[proc]]=await db.query("SELECT id FROM processes WHERE process_code='DO'");
 const product='SYNTHETIC_IDEMPOTENCY_DO';
 await db.execute("INSERT INTO product_standards(process_id,work_type,product_code,standard_output) VALUES(?,'',?,100)",[proc.id,product]);
 await db.execute('INSERT IGNORE INTO worker_processes(worker_id,process_id) VALUES(?,?)',[worker.workerId,proc.id]);
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const tag='IDEMPOTENCY_'+crypto.randomUUID();
 const payload={process_id:Number(proc.id),work_date:date,shift:'C',operation_type:'NORMAL',operation_mode:'MANUAL',machine_no:'',product_name:product,training_percent:100,total_time:1,deduction_time:0,actual_time:1,standard_output:100,actual_output:10,tt_ok:10,tt_ng:0,defects:[],deductions:[],client_request_id:crypto.randomUUID(),note:tag};
 async function submit(body){
  const r=await fetch(origin+'/api/production-temp',{method:'POST',redirect:'error',headers:{authorization:'Bearer '+tokens[0],'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  return {status:r.status,body:await r.json()};
 }
 const results=await Promise.all(Array.from({length:8},()=>submit(payload)));
 const created=results.filter(x=>x.status===201),retries=results.filter(x=>x.status===200);
 assert.equal(created.length,1,'exactly one creation');assert.equal(retries.length,7,'all concurrent retries succeed');
 const id=Number(created[0].body.id);assert.ok(id>0);
 for(const x of retries){assert.equal(x.body.duplicate,true);assert.equal(Number(x.body.id),id);assert.deepEqual(x.body.ids.map(Number),[id]);}
 const mismatch=await submit({...payload,tt_ok:11,actual_output:11});
 assert.equal(mismatch.status,409);assert.equal(mismatch.body.code,'CLIENT_REQUEST_PAYLOAD_MISMATCH');
 const [parents]=await db.query('SELECT id,extra_data FROM production_reports_temp WHERE worker_id=? AND client_request_id=?',[worker.workerId,payload.client_request_id]);
 assert.equal(parents.length,1);assert.equal(Number(parents[0].id),id);
 async function counts(ids){
  const [rows]=await db.query("SELECT (SELECT COUNT(*) FROM report_versions WHERE report_type='temp' AND report_id IN (?)) AS version_count,(SELECT COUNT(*) FROM report_action_logs WHERE report_type='temp' AND action='CREATE' AND report_id IN (?)) AS action_count,(SELECT COUNT(*) FROM production_temp_machine_lines WHERE temp_report_id IN (?)) AS machine_line_count",[ids,ids,ids]);
  return Object.fromEntries(Object.entries(rows[0]).map(([k,v])=>[k,Number(v)]));
 }
 assert.deepEqual(await counts([id]),{version_count:1,action_count:1,machine_line_count:0});
 // Legacy group fixture: use the exact immutable fingerprint persisted by the
 // real HTTP creation. The group key is excluded from the fingerprint by design.
 // This exercises actual HTTP group lookup, not creation of a new machine group.
 const extra=typeof parents[0].extra_data==='string'?JSON.parse(parents[0].extra_data):parents[0].extra_data;
 const group=crypto.randomUUID();
 const ids=[];
 for(let i=0;i<2;i++){
  const [row]=await db.execute("INSERT INTO production_reports_temp(worker_id,process_id,work_date,shift,client_request_id,extra_data,status) VALUES(?,?,?,?,?,?,'pending')",[worker.workerId,proc.id,date,'C',group+':child:'+i,JSON.stringify({...extra,machine_group_request_id:group})]);
  ids.push(Number(row.insertId));
  await db.execute('INSERT INTO production_temp_machine_lines(temp_report_id,machine_code,product_code) VALUES(?,?,?)',[row.insertId,'SYNTHETIC_'+i,product]);
 }
 const before=await counts(ids);assert.equal(before.machine_line_count,2);
 const groupReplies=await Promise.all(Array.from({length:4},()=>submit({...payload,client_request_id:group})));
 for(const x of groupReplies){assert.equal(x.status,200);assert.equal(x.body.duplicate,true);assert.equal(Number(x.body.id),ids[0]);assert.deepEqual(x.body.ids.map(Number),ids);}
 const groupMismatch=await submit({...payload,client_request_id:group,tt_ok:11,actual_output:11});
 assert.equal(groupMismatch.status,409);assert.equal(groupMismatch.body.code,'CLIENT_REQUEST_PAYLOAD_MISMATCH');
 assert.deepEqual(await counts(ids),before);
 const [[groupCount]]=await db.query("SELECT COUNT(*) n FROM production_reports_temp WHERE worker_id=? AND JSON_UNQUOTE(JSON_EXTRACT(extra_data,'$.machine_group_request_id'))=?",[worker.workerId,group]);
 assert.equal(Number(groupCount.n),2);
 const evidence={concurrentRequests:8,created:1,exactRetries:7,mismatchRejected:true,groupFixture:'legacy persisted children; HTTP retry only',groupRetries:4,groupChildCount:2,groupMismatchRejected:true,auditCountsUnchanged:true,machineLinesUnchanged:true};
 fs.writeFileSync(out,JSON.stringify(evidence,null,2));console.log('IDEMPOTENCY_HTTP '+JSON.stringify(evidence));
 }finally{await db.end();}
}
main().catch(e=>{console.error('IDEMPOTENCY_HTTP_FAILED',e.code||e.name,e.message);process.exitCode=1;});
