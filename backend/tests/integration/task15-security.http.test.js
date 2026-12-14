'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const jwt=require('jsonwebtoken');
const h=require('./harness');
const opts={skip:h.skipReason};
let db,worker,peer,manager,lead,admin,wt,pt,mt,lt,at,ids=[];
const req=(method,path,token,body,headers)=>h.request(method,path,{token,body,headers});
const status=(res,expected)=>assert.equal(res.status,expected,JSON.stringify(res.body));
const snapshot=async()=>{const [a]=await db.query('SELECT * FROM production_reports_temp ORDER BY id');const [b]=await db.query('SELECT * FROM production_reports ORDER BY id');return JSON.stringify([a,b]);};
test.before(async()=>{
 if(!h.enabled)return;
 ({db}=await h.start());
 const codes=['GC','MAI','DO','K1','K2','CAN','EP','XLBV','SX3'];
 worker=await h.createUser(db,{username:'SEC-W',role:'worker',processCodes:codes});
 peer=await h.createUser(db,{username:'SEC-P',role:'worker',processCodes:['XLBV']});
 manager=await h.createUser(db,{username:'sec-manager',role:'manager',processCodes:['XLBV']});
 lead=await h.createUser(db,{username:'sec-lead',role:'lead',processCodes:['XLBV']});
 admin=await h.createUser(db,{username:'sec-admin',role:'admin'});
 wt=(await h.loginWorker(worker.workerCode)).token;pt=(await h.loginWorker(peer.workerCode)).token;
 mt=(await h.loginManagement(manager.username,manager.password)).token;
 lt=(await h.loginManagement(lead.username,lead.password)).token;
 at=(await h.loginManagement(admin.username,admin.password)).token;
 assert.ok(wt&&pt&&mt&&lt&&at);
 for(const code of codes){
  const [[p]]=await db.query('SELECT id FROM processes WHERE process_code=?',[code]);
  const [row]=await db.query("INSERT INTO production_reports_temp (worker_id,process_id,work_date,shift,product_name,operation_mode,tt_ok,tt_ng,actual_output,actual_time,total_time,deduction_time,standard_output,status) VALUES (?,?,?,?,?,'MANUAL',10,0,10,2,2,0,100,'pending')",[worker.workerId,p.id,h.vnDate(-1),'A','SEC-'+code]);
  ids.push({code,id:row.insertId,process:p.id});
 }
});
test.after(async()=>{if(h.enabled)await h.stop();});
test('SEC-03 MAIN audience, legacy rejection, refresh and session replacement',opts,async()=>{
 const login=await h.loginManagement(manager.username,manager.password);status(login,200);mt=login.token;
 const decoded=jwt.decode(mt);assert.equal(decoded.aud,'ktc-wms:main');
 const {aud,iat,exp,...claims}=decoded;
 for(const token of [jwt.sign(claims,process.env.JWT_SECRET,{expiresIn:'5m'}),jwt.sign(claims,process.env.JWT_SECRET,{audience:'ktc-wms:test',expiresIn:'5m'}),jwt.sign(claims,process.env.JWT_SECRET,{audience:'ktc-wms:main',expiresIn:-1})])status(await req('GET','/api/auth/session',token),401);
 const cookie=login.headers.get('set-cookie');assert.ok(cookie);
 const refresh=await req('POST','/api/auth/refresh',null,{}, {Cookie:cookie.split(';')[0]});status(refresh,200);
 mt=refresh.body.token;assert.equal(jwt.decode(mt).aud,'ktc-wms:main');status(await req('GET','/api/auth/session',mt),200);
 const old=mt;mt=(await h.loginManagement(manager.username,manager.password)).token;assert.ok(mt);
 status(await req('GET','/api/auth/session',old),401);
});
test('SEC-01 SEC-04 invalid batches and typed inputs leave reports unchanged',opts,async()=>{
 const before=await snapshot();
 for(const path of ['/api/production-temp/approve','/api/production-temp/approve-selected'])for(const invalid of [[ids[0].id,ids[0].id],Array.from({length:101},(_,i)=>i+1),['invalid'],[]])status(await req('POST',path,at,{ids:invalid}),422);
 for(const patch of [{work_date:'2026-02-30'},{shift:{}},{product_name:{}},{machine_no:[]}])status(await req('POST','/api/production-temp',wt,{process_id:ids[0].process,work_date:h.vnDate(-1),shift:'A',...patch}),422);
 assert.equal(await snapshot(),before);
});
test('SEC-05 nine process scope, IDOR, role ceiling, injection and CORS',opts,async()=>{
 const before=await snapshot();
 for(const x of ids){
  const path='/api/production-temp/'+x.id;
  status(await req('GET',path,wt),200);
  status(await req('GET',path,pt),403);
  status(await req('GET',path,at),200);
  for(const token of [mt,lt])status(await req('GET',path,token),x.code==='XLBV'?200:403);
  status(await req('PUT',path,pt,{tt_ok:999}),403);
 }
 status(await req('GET','/api/permissions/matrix',wt),403);
 status(await req('GET','/api/auth/session',wt,undefined,{Origin:'https://invalid.example'}),403);
 status(await req('GET','/api/auth/session',wt,undefined,{Origin:'http://localhost:5173'}),200);
 const injection=await req('GET','/api/production-temp/'+encodeURIComponent("1 OR 1=1"),wt);
 assert.ok([400,404,422].includes(injection.status),JSON.stringify(injection.body));
 assert.equal(await snapshot(),before);
});
test('SEC-07 SEC-08 committed revocation, audit actor and transactional rollback',opts,async()=>{
 const path='/api/permissions/users/'+manager.userId+'/REPORT_PENDING_VIEW';
 const report='/api/production-temp/'+ids.find(x=>x.code==='XLBV').id;
 status(await req('GET',report,mt),200);
 status(await req('PUT',path,at,{allowed:false}),200);
 status(await req('GET',report,mt),403);
 const [[audit]]=await db.query("SELECT user_id FROM activity_logs WHERE action='PERMISSION_OVERRIDE_REVOKED' AND entity_id=? ORDER BY id DESC LIMIT 1",[manager.userId+':REPORT_PENDING_VIEW']);
 assert.equal(Number(audit.user_id),admin.userId);
 // An independent DB writer simulates a committed change from another instance;
 // no process-local invalidation is invoked.
 await db.query("UPDATE user_permission_overrides SET allowed=1 WHERE user_id=? AND permission_code='REPORT_PENDING_VIEW'",[manager.userId]);
 status(await req('GET',report,mt),200);
 await db.query("CREATE TRIGGER sec_audit_fail BEFORE INSERT ON activity_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit failure'");
 try{
  const rejected=await req('PUT',path,at,{allowed:false});assert.equal(rejected.status,500);
  const [[row]]=await db.query("SELECT allowed FROM user_permission_overrides WHERE user_id=? AND permission_code='REPORT_PENDING_VIEW'",[manager.userId]);assert.equal(Number(row.allowed),1);
 }finally{await db.query('DROP TRIGGER sec_audit_fail');}
 status(await req('GET',report,mt),200);
});
test('SEC-06 refresh network bucket survives credential changes',opts,async()=>{
 let last;
 for(let i=0;i<12;i++){last=await req('POST','/api/auth/refresh',null,{refreshToken:'synthetic-invalid-'+i});if(last.status===429)break;}
 status(last,429);assert.equal(last.body.code,'REFRESH_NETWORK_RATE_LIMITED');assert.ok(Number(last.headers.get('retry-after'))>0);
});

test('SEC-02 actual audit DB redacts nested credential aliases',opts,async()=>{
 const requestId='task15-redaction-'+require('node:crypto').randomUUID();
 const synthetic='SYNTHETIC-ONLY-'+require('node:crypto').randomUUID();
 const body=await h.manualReportBody(db,{processCode:'XLBV',actualHours:2,deductionHours:0,ok:10,workDate:h.vnDate(-2)});
 body.extra_data={...body.extra_data,xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:2}};
 // Unknown top-level fields exercise generic audit capture without persisting
 // arbitrary secrets into the report's business extra_data.
 Object.assign(body,{Password:synthetic,securityProbe:{'API-Key':synthetic,nested:[{refresh_token:synthetic,Authorization:synthetic,privateKey:synthetic,ordinary:'visible-control'}]}});
 const result=await req('POST','/api/production-temp',wt,body,{'X-Request-Id':requestId});
 status(result,201);
 let audit;
 for(let i=0;i<50;i++){
  const [rows]=await db.query("SELECT user_id,metadata_json FROM activity_logs WHERE action='CREATE' AND JSON_UNQUOTE(JSON_EXTRACT(metadata_json,'$.request_id'))=? ORDER BY id DESC LIMIT 1",[requestId]);
  if(rows.length){audit=rows[0];break;}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.ok(audit,'actual generic audit row must exist');
 assert.equal(Number(audit.user_id),worker.userId);
 const metadata=typeof audit.metadata_json==='string'?JSON.parse(audit.metadata_json):audit.metadata_json;
 assert.equal(metadata.body.Password,'[redacted]');
 assert.equal(metadata.body.securityProbe['API-Key'],'[redacted]');
 for(const key of ['refresh_token','Authorization','privateKey'])assert.equal(metadata.body.securityProbe.nested[0][key],'[redacted]');
 assert.equal(metadata.body.securityProbe.nested[0].ordinary,'visible-control');
 assert.ok(!JSON.stringify(metadata).includes(synthetic));
 console.log('TASK15_SEC02_AUDIT_DB_REDACTION_PASS');
});
test('SEC-08 independent backend processes enforce committed revocation immediately',opts,async()=>{
 const {fork}=require('node:child_process');
 const path=require('node:path');
 const child=fork(path.join(__dirname,'task15-peer-backend.cjs'),[],{stdio:['ignore','inherit','inherit','ipc'],env:{...process.env}});
 try{
  const peerInfo=await new Promise((resolve,reject)=>{
   child.once('error',reject);
   child.once('exit',code=>reject(new Error('peer backend exited '+code)));
   child.once('message',resolve);
  });
  assert.notEqual(peerInfo.pid,process.pid);
  assert.match(peerInfo.url,/^http:\/\/127\.0\.0\.1:\d+$/);
  const report='/api/production-temp/'+ids.find(x=>x.code==='XLBV').id;
  const permission='/api/permissions/users/'+manager.userId+'/REPORT_PENDING_VIEW';
  const peerReq=async(method,route,token,body)=>{
   const response=await fetch(peerInfo.url+route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
   return {status:response.status,body:await response.json()};
  };
  const before=await snapshot();
  status(await req('GET',report,mt),200);
  status(await peerReq('GET',report,mt),200);
  // Warm both permission caches explicitly before revoking.
  status(await req('GET','/api/permissions/me',mt),200);
  status(await peerReq('GET','/api/permissions/me',mt),200);
  status(await req('PUT',permission,at,{allowed:false}),200);
  status(await req('GET',report,mt),403);
  status(await peerReq('GET',report,mt),403);
  status(await peerReq('PUT',permission,at,{allowed:true}),200);
  status(await req('GET',report,mt),200);
  status(await peerReq('GET',report,mt),200);
  status(await peerReq('PUT',permission,at,{allowed:false}),200);
  status(await req('GET',report,mt),403);
  status(await peerReq('GET',report,mt),403);
  const [[row]]=await db.query("SELECT allowed FROM user_permission_overrides WHERE user_id=? AND permission_code='REPORT_PENDING_VIEW'",[manager.userId]);
  assert.equal(Number(row.allowed),0);
  assert.equal(await snapshot(),before);
  console.log('TASK15_SEC08_TWO_BACKENDS_REVOCATION_PASS');
 }finally{
  if(child.exitCode===null&&child.signalCode===null){const done=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGKILL');await done;}
 }
});
