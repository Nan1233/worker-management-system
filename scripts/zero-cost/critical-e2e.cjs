#!/usr/bin/env node
const fs=require('fs'),path=require('path'),crypto=require('crypto'); const {Client}=require('./http.cjs');
const {spawnSync}=require('node:child_process');
const target=String(process.env.LOCAL_BACKEND_URL||'http://127.0.0.1:19080');
let parsed;
try { parsed=new URL(target); } catch { console.error('KTC_CRITICAL_E2E_BLOCKED: invalid API URL'); process.exit(2); }
if (!['http:','https:'].includes(parsed.protocol) ||
    !['localhost','127.0.0.1','[::1]'].includes(parsed.hostname.toLowerCase()) ||
    parsed.username || parsed.password || parsed.pathname!=='/' || parsed.search || parsed.hash) {
  console.error('KTC_CRITICAL_E2E_BLOCKED: only loopback API allowed');
  process.exit(2);
}
const guard=spawnSync(process.execPath,[path.resolve(__dirname,'../../backend/scripts/e2e-db-guard.cjs')],{env:process.env,stdio:'inherit'});
if (guard.error || guard.status!==0) {
  console.error('KTC_CRITICAL_E2E_BLOCKED: isolated E2E DB guard failed');
  process.exit(2);
}
const mysql=require('../../backend/node_modules/mysql2/promise');
const fixture=JSON.parse(fs.readFileSync(path.resolve(process.env.KTC_ZERO_COST_FIXTURE||'validation-artifacts/fixture.json'),'utf8'));
const outDir=path.resolve(process.env.KTC_VALIDATION_DIR||'validation-artifacts'); fs.mkdirSync(outDir,{recursive:true});
const runId=`KTC_E2E_LOCAL_${new Date().toISOString().replace(/[-:.TZ]/g,'')}_${crypto.randomUUID().replace(/-/g,'')}`; const base=process.env.LOCAL_BACKEND_URL||'http://127.0.0.1:19080'; const w=new Client(base),m=new Client(base); const rows=[]; const artifacts={runId,tempIds:[],approvedIds:[],machineEventIds:[],excel:[]};
const dbCfg={host:process.env.DB_HOST,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME,ssl:{rejectUnauthorized:true}};
function d(days){const x=new Date();x.setUTCDate(x.getUTCDate()+days);return x.toISOString().slice(0,10)}
function basePayload(p,days=0,extra={}){const proc=fixture.processes[p]; const one=proc.machines[0]; return {process_id:proc.id,work_date:d(days),shift:'A',operation_type:'NORMAL',operation_mode:one?'MACHINE':'MANUAL',machine_no:one?.code||'',product_name:proc.product,training_percent:100,total_time:1,deduction_time:0,actual_time:1,standard_output:100,actual_output:10,tt_ok:10,tt_ng:0,defects:[],deductions:[],client_request_id:crypto.randomUUID(),note:`${runId} ${p}`,...extra};}
async function tc(n,name,fn){try{const ev=await fn(); const ok=ev.ok!==false; rows.push({n,name,result:ok?'PASS':'FAIL',...ev}); if(!ok)process.exitCode=1;}catch(e){rows.push({n,name,result:'FAIL',evidence:e.message});process.exitCode=1}}
async function cleanupRun(db){
  if(process.env.KTC_E2E_KEEP_DATA==='1'){
    console.warn('KTC_E2E_KEEP_DATA=1: E2E fixtures intentionally retained in isolated database');
    return;
  }
  const like=`%${runId.replace(/[!%_]/g, char=>`!${char}`)}%`;
  const errors=[];
  for(const [table,column] of [['production_reports_temp','note'],['production_reports','note'],['machine_production_events','note']]){
    try{
      const [tables]=await db.query(`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?`,[table]);
      if(Number(tables[0]?.n||0)>0)await db.query(`DELETE FROM \`${table}\` WHERE \`${column}\` LIKE ? ESCAPE '!'`,[like]);
    }catch(error){
      errors.push(`${table}: ${error.message}`);
      console.error(`KTC_E2E_CLEANUP_FAILED ${table}: ${error.message}`);
    }
  }
  if(errors.length)throw new Error(`E2E cleanup failed for ${errors.length} table(s): ${errors.join('; ')}`);
}
async function verifyWriterDatabaseSession(db){
 const [rows]=await db.query('SELECT DATABASE() AS database_name');
 const actual=String(rows?.[0]?.database_name||'').trim();
 if(actual!=='worker_management_e2e'){
   throw new Error('KTC_E2E_WRITER_BLOCKED: unexpected active database');
 }
}
async function main(){const db=await mysql.createConnection(dbCfg);
 try {
   await verifyWriterDatabaseSession(db);
 } catch(error) {
   try { await db.end(); } catch(closeError) { throw new AggregateError([error,closeError],'E2E writer DB verification and close failed'); }
   throw error;
 }
 let executionError=null;
 try {
 await tc(1,'Worker login',async()=>{const r=await w.req('POST','/api/auth/login',{username:fixture.worker.code,access_type:'worker'});return {ok:r.status===200,status:r.status}});
 const oldCookie=w.cookies; await tc(2,'Refresh',async()=>{const r=await w.req('POST','/api/auth/refresh',{});return {ok:r.status===200&&w.cookies!==oldCookie,status:r.status}});
 await tc(3,'Logout + relogin',async()=>{const a=await w.req('POST','/api/auth/logout',{});const old=w.token;w.token='';w.cookies='';const b=await w.req('POST','/api/auth/login',{username:fixture.worker.code,access_type:'worker'});return {ok:[200,204].includes(a.status)&&b.status===200&&w.token!==old,status:b.status}});
 let normalPayload=basePayload('DO'); await tc(4,'Normal report',async()=>{const r=await w.req('POST','/api/production-temp',normalPayload);if(r.data?.id)artifacts.tempIds.push(r.data.id);return {ok:r.status===201,status:r.status,recordId:r.data?.id}});
 let dupToken=''; await tc(5,'Duplicate detection',async()=>{const p={...normalPayload,client_request_id:crypto.randomUUID()};const r=await w.req('POST','/api/production-temp',p);dupToken=r.data?.duplicate_confirmation_token||'';return {ok:r.status===409&&!!dupToken,status:r.status}});
 await tc(6,'Intentional duplicate',async()=>{const p={...normalPayload,client_request_id:crypto.randomUUID(),duplicate_confirmation_token:dupToken,force_create:true};const r=await w.req('POST','/api/production-temp',p);if(r.data?.id)artifacts.tempIds.push(r.data.id);return {ok:r.status===201,status:r.status}});
 await tc(7,'Backdate -14',async()=>{const r=await w.req('POST','/api/production-temp',basePayload('DO',-14));if(r.data?.id)artifacts.tempIds.push(r.data.id);return {ok:r.status===201,status:r.status}});
 await tc(8,'Backdate -15',async()=>{const r=await w.req('POST','/api/production-temp',basePayload('DO',-15));return {ok:r.status===422,status:r.status}});
 await tc(9,'Future date',async()=>{const r=await w.req('POST','/api/production-temp',basePayload('DO',1));return {ok:r.status===422,status:r.status}});
 await tc(10,'MAI multi-machine',async()=>{const proc=fixture.processes.MAI;const p=basePayload('MAI');p.machine_no='';p.machine_lines=proc.machines.slice(0,2).map(x=>({machine_code:x.code,product_code:proc.product,machine_time_hours:1,ok_quantity:10,ng_quantity:0,defects:[]}));const r=await w.req('POST','/api/production-temp',p);if(r.data?.id)artifacts.tempIds.push(r.data.id);return {ok:r.status===201,status:r.status}});
 for(const [n,code] of [[11,'DO'],[12,'EP'],[13,'CAN']])await tc(n,`${code} 1:1`,async()=>{const proc=fixture.processes[code];const p=basePayload(code);p.machine_no='';p.machine_lines=[{machine_code:proc.machines[0].code,product_code:proc.product,machine_time_hours:1,ok_quantity:5,ng_quantity:0,defects:[]},{machine_code:proc.machines[0].code,product_code:proc.product,machine_time_hours:1,ok_quantity:5,ng_quantity:0,defects:[]}];const r=await w.req('POST','/api/production-temp',p);return {ok:r.status===422,status:r.status}});
 await tc(14,'K1/K2 single/manual',async()=>{const proc=fixture.processes.K1;const p=basePayload('K1');p.machine_no='';p.machine_lines=[0,1].map(()=>({machine_code:proc.machines[0].code,product_code:proc.product,machine_time_hours:1,ok_quantity:5,ng_quantity:0,defects:[]}));const r=await w.req('POST','/api/production-temp',p);return {ok:r.status===422,status:r.status}});
 await tc(15,'GC auto machines 5/6/7/11: four distinct accepted, fifth rejected',async()=>{const proc=fixture.processes.GC;const required=['5','6','7','11'];const byCode=new Map((Array.isArray(proc.machines)?proc.machines:[]).map(x=>[String(x.code),x]));const four=required.map(code=>byCode.get(code));const missing=required.filter((code,i)=>!four[i]||!four[i].id);if(missing.length)return {ok:false,status:0,evidence:'Fixture missing required distinct GC machines: '+missing.join(', ')};const codes=four.map(x=>String(x.code));if(new Set(codes).size!==4||new Set(four.map(x=>String(x.id))).size!==4)return {ok:false,status:0,evidence:'GC fixture machine identities are not distinct'};const fifth=(Array.isArray(proc.machines)?proc.machines:[]).find(x=>x?.id&&x?.code&&!codes.includes(String(x.code)));if(!fifth)return {ok:false,status:0,evidence:'Fixture needs a fifth distinct GC machine to verify overflow'};const makeLine=x=>({machine_code:String(x.code),product_code:proc.product,machine_time_hours:1,ok_quantity:1,ng_quantity:0,defects:[]});const valid={...basePayload('GC'),machine_no:'',machine_lines:four.map(makeLine)};const a=await w.req('POST','/api/production-temp',valid);if(a.data?.id)artifacts.tempIds.push(a.data.id);const invalid={...valid,client_request_id:crypto.randomUUID(),machine_lines:[...four.map(makeLine),makeLine(fifth)]};const b=await w.req('POST','/api/production-temp',invalid);return {ok:a.status===201&&b.status===422,status:b.status,evidence:JSON.stringify({acceptedMachines:codes,rejectedFifth:String(fifth.code),validStatus:a.status,overflowStatus:b.status})}});
 await tc(16,'GC physical machine event accounting',async()=>{const gc=fixture.processes.GC;const lg=await m.req('POST','/api/auth/login',{username:fixture.manager.username,password:fixture.manager.password,access_type:'management'});if(lg.status!==200)return {ok:false,status:lg.status};const payload={process_id:gc.id,machine_id:gc.machines.find(x=>x.code==='5').id,machine_code:'5',product_code:gc.product,work_date:d(0),shift:'B',physical_ok_quantity:100,physical_ng_quantity:0,machine_time_hours:1,standard_output:100,note:runId};const r=await m.req('POST','/api/machine-production-events',payload);if(r.data?.id)artifacts.machineEventIds.push(r.data.id);return {ok:[200,201].includes(r.status),status:r.status}});
 await tc(17,'KQD allowlist',async()=>{const gc=fixture.processes.GC;const kqd={...basePayload('GC'),operation_mode:'MACHINE',machine_no:'5',tt_ok:10,tt_ng:2,actual_output:10,defects:[{defect_type_id:gc.defects.KQD,quantity:1},{defect_type_id:gc.defects.KQD_TEST,quantity:1}],client_request_id:crypto.randomUUID()};const r=await w.req('POST','/api/production-temp',kqd);return {ok:r.status===201,status:r.status}});
 await tc(18,'manager_processes authorization',async()=>{const a=await m.req('GET',`/api/production-temp/pending?process_id=${fixture.processes.DO.id}`);const b=await m.req('GET',`/api/production-temp/pending?process_id=${fixture.processes.SX3.id}`);return {ok:a.status===200&&b.status===403,status:b.status}});
 let approvedId=null;await tc(19,'Approve/reject',async()=>{const id=artifacts.tempIds[0];const a=await m.req('POST','/api/production-temp/approve-selected',{ids:[id]});approvedId=a.data?.data?.approved_ids?.[0]||a.data?.data?.ids?.[0]||null;return {ok:a.status===200&&!!approvedId,status:a.status,recordId:approvedId}});
 await tc(20,'Approved edit conflict',async()=>{if(!approvedId)return {ok:false,status:0,evidence:'approved id unavailable'};const g=await m.req('GET',`/api/production/${approvedId}`);const ts=g.data?.data?.updated_at;if(g.status!==200||!ts)return {ok:false,status:g.status};const u1=await m.req('PUT',`/api/production/${approvedId}`,{expected_updated_at:ts,note:`${runId} update1`,reason:'E2E'});const u2=await m.req('PUT',`/api/production/${approvedId}`,{expected_updated_at:ts,note:`${runId} stale`,reason:'E2E'});return {ok:u1.status===200&&u2.status===409&&u2.data?.code==='REPORT_VERSION_CONFLICT',status:u2.status}});
 await tc(21,'Excel export data',async()=>{const r=await m.req('GET',`/api/reports/export-excel/company-data?month=${d(0).slice(0,7)}`);return {ok:r.status===200,status:r.status}});
 await tc(22,'Excel import real-diff',async()=>{if(!approvedId)return {ok:false,status:0};const g=await m.req('GET',`/api/production/${approvedId}`);const unchanged=await m.req('POST','/api/production/excel-sync',{changes:[]});const changed=await m.req('POST','/api/production/excel-sync',{changes:[{id:approvedId,expected_updated_at:g.data?.data?.updated_at,patch:{note:`${runId} excel-diff`},source:{file:'KTC_E2E.xlsx'}}]});return {ok:[200,204,422].includes(unchanged.status)&&changed.status===200,status:changed.status}});
 await tc(23,'Final logout cleanup',async()=>{const a=await w.req('POST','/api/auth/logout',{});w.token='';w.cookies='';const b=await w.req('GET','/api/production-temp/my');return {ok:[200,204].includes(a.status)&&[401,403].includes(b.status),status:b.status}});
 await tc(24,'All selectable products have standards',async()=>{const [tables]=await db.query(`SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('product_standards','processes')`);if(Number(tables[0]?.n)!==2)return {ok:false,evidence:'required tables missing'};const [rows]=await db.query(`SELECT ps.process_id, ps.work_type, ps.product_code, ps.standard_output FROM product_standards ps WHERE LOWER(COALESCE(ps.status,'active'))='active' AND (ps.standard_output IS NULL OR ps.standard_output<=0)`);return {ok:rows.length===0,status:rows.length,evidence:rows.length?JSON.stringify(rows.slice(0,20)):'no active standard with null/zero output'}});
 } catch(error) {
   executionError=error;
 } finally {
   const cleanupErrors=[];
   try { await cleanupRun(db); } catch(error) { cleanupErrors.push(error); }
   try { await db.end(); } catch(error) { cleanupErrors.push(error); }
   try {
     fs.writeFileSync(path.join(outDir,'critical-e2e.json'),JSON.stringify({runId,rows,artifacts,executionError:executionError?.message||null,cleanupErrors:cleanupErrors.map(e=>e.message)},null,2));
   } catch(error) { cleanupErrors.push(error); }
   console.table(rows.map(({n,name,result,status,code,recordId})=>({n,name,result,status,code,recordId})));
   const success=!executionError&&cleanupErrors.length===0&&rows.length===24&&rows.every(x=>x.result==='PASS');
   console.log(`KTC_CRITICAL_E2E=${success?'PASS':'FAIL'}`);
   if(!success)process.exitCode=1;
   if(executionError||cleanupErrors.length)throw new AggregateError([...(executionError?[executionError]:[]),...cleanupErrors],'E2E execution or cleanup failed');
 }
}
main().catch(e=>{console.error('KTC_CRITICAL_E2E_FATAL',e.stack||e);process.exit(1)});
