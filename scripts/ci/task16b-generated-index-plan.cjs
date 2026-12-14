'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const mysql=require('../../backend/node_modules/mysql2/promise');
const baseline="SELECT id, status, client_request_id,\n                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$._ktc_request_fingerprint_v1')) AS request_fingerprint,\n                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id')) AS gc_group_request_id,\n                JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id')) AS machine_group_request_id\n           FROM production_reports_temp\n          WHERE worker_id=?\n            AND (client_request_id=?\n                 OR JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id'))=?\n                 OR JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id'))=?)\n          ORDER BY id ASC";
const schema=fs.readFileSync(path.join(__dirname,'../../backend/database/KTC_FULL_DATABASE_CANONICAL_20260817.sql'),'utf8');
const ddl=schema.match(/^CREATE TABLE IF NOT EXISTS production_reports_temp \([\s\S]*?^\)[^;\n]*;/m)[0];
const options={host:'127.0.0.1',port:Number(process.env.KTC_PROOF_PORT||3306),user:'root',password:process.env.KTC_PROOF_TIDB==='1'?'':'disposable',database:'proof'};
const gc="JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id'))";
const mai="JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id'))";
// A bounded prefix is an index filter only: retain the full original JSON
// predicate to reject prefix collisions and preserve long historical keys.
const prefix=expr=>"LEFT("+expr+",128)";
const projection=baseline.slice(0,baseline.indexOf('WHERE worker_id=?'));
const indexedSql=projection+"FORCE INDEX (idx_ktc_worker_request) WHERE worker_id=? AND client_request_id=? UNION DISTINCT "+projection+"FORCE INDEX (idx_ktc_gc_group) WHERE worker_id=? AND ktc_gc_group_prefix=LEFT(?,128) AND "+gc+"=? UNION DISTINCT "+projection+"FORCE INDEX (idx_ktc_mai_group) WHERE worker_id=? AND ktc_mai_group_prefix=LEFT(?,128) AND "+mai+"=? ORDER BY id ASC";
const canUseIndex=k=>/^[\x20-\x7e]{0,120}$/.test(k);
const indexed=k=>canUseIndex(k)?indexedSql:baseline;
const params=k=>[[1,k,k,k],canUseIndex(k)?[1,k,1,k,k,1,k,k]:[1,k,k,k]];
async function main(){
 const db=await mysql.createConnection(options);
 try{
 const [[identity]]=await db.query('SELECT DATABASE() AS db, VERSION() AS version');
 assert.equal(identity.db,'proof');console.log('ENGINE',identity.version);
 // Probe the legacy comparison, not a guessed engine-specific default.
 // Use a deliberately broader collation for the index prefilter; the
 // unchanged JSON predicate is still authoritative for every returned row.
 const [[collation]]=await db.query("SELECT COLLATION(JSON_UNQUOTE(JSON_EXTRACT('{\\\"k\\\":\\\"MiXeD\\\"}', '$.k'))) AS json_collation, @@collation_connection AS connection_collation");
 console.log('LEGACY_COLLATION',collation);

 await db.query('SET FOREIGN_KEY_CHECKS=0');
 await db.query(ddl);
 const [[table]]=await db.query('SHOW CREATE TABLE production_reports_temp');console.log('CANONICAL_DDL',table);
 const columns='worker_id,process_id,work_date,entry_date,shift,status,client_request_id,extra_data';
 const row=(id,extra,worker=1)=>[worker,1,'2026-12-01','2026-12-01','A','pending',id,extra===null?null:JSON.stringify(extra)];
 const insert=async rows=>db.query('INSERT INTO production_reports_temp ('+columns+') VALUES ?', [rows]);
 for(let i=0;i<20;i++)await insert(Array.from({length:500},(_,j)=>row('history-'+(i*500+j),{})));
 const long='x'.repeat(128);
 await insert([row('gc-1',{gc_group_request_id:'gc-only'}),row('gc-2',{gc_group_request_id:'gc-only'}),row('mai-1',{machine_group_request_id:'mai-only'}),row('mai-2',{machine_group_request_id:'mai-only'}),row('both',{gc_group_request_id:'both',machine_group_request_id:'both'}),row('other',{gc_group_request_id:'gc-only'},2),row('legacy',null),row('json-null',{gc_group_request_id:null}),row('numeric',{machine_group_request_id:123}),row('long-1',{gc_group_request_id:long+'a'}),row('long-2',{gc_group_request_id:long+'b'}),row('case',{gc_group_request_id:'MiXeD'}),row('trailing',{gc_group_request_id:'space '}),row('unicode',{machine_group_request_id:'日本語é😀'}),row('accent',{gc_group_request_id:'École'}),row('decomposed',{machine_group_request_id:'e\u0301'}),row('sharp-s',{gc_group_request_id:'Straße'}),row('null-id',{}),row(null,{gc_group_request_id:'null-client'}),row('long-case',{machine_group_request_id:'X'.repeat(128)+'a'}),row('leading',{gc_group_request_id:' space'}),row('empty',{gc_group_request_id:''})]);
 const keys=['absent','gc-only','mai-only','both','legacy','null','123',long+'a',long+'b','MiXeD','mixed','space','space ','日本語é😀','日本語e😀','École','ecole','e\u0301','é','e','Straße','STRASSE','null-client','X'.repeat(128)+'a',' space','','history-9999'];
 const original=new Map();for(const k of keys){const [rows]=await db.query(baseline,params(k)[0]);original.set(k,rows);}
 async function writes(tag){const samples=[];for(let i=0;i<20;i++){const start=process.hrtime.bigint();await insert(Array.from({length:50},(_,j)=>row(tag+i+'-'+j,{gc_group_request_id:tag+i})));samples.push(Number(process.hrtime.bigint()-start)/1e6);}console.log('WRITE_TIMINGS',tag,JSON.stringify(samples));}
 await writes('before-');
 const start=process.hrtime.bigint();
 // The prefilter must be a superset of legacy comparisons, including TiDB's
 // case-insensitive JSON comparison. The original predicate rejects extras.
 await db.query("ALTER TABLE production_reports_temp ADD COLUMN ktc_gc_group_prefix VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci GENERATED ALWAYS AS ("+prefix(gc)+") VIRTUAL");
 await db.query("ALTER TABLE production_reports_temp ADD COLUMN ktc_mai_group_prefix VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci GENERATED ALWAYS AS ("+prefix(mai)+") VIRTUAL");
 await db.query('ALTER TABLE production_reports_temp ADD INDEX idx_ktc_worker_request(worker_id,client_request_id)');
 await db.query('ALTER TABLE production_reports_temp ADD INDEX idx_ktc_gc_group(worker_id,ktc_gc_group_prefix)');
 await db.query('ALTER TABLE production_reports_temp ADD INDEX idx_ktc_mai_group(worker_id,ktc_mai_group_prefix)');
 console.log('DDL_MS',Number(process.hrtime.bigint()-start)/1e6);
 await db.query('ANALYZE TABLE production_reports_temp');
 for(const k of keys){const [a]=await db.query(baseline,params(k)[0]);const [b]=await db.query(indexed(k),params(k)[1]);assert.deepEqual(a,original.get(k));assert.deepEqual(b,a);console.log('INDEX_PARITY',JSON.stringify(k),a.length);}
 for(const k of ['absent','gc-only','mai-only','history-9999',long+'a']){
  const p=params(k),sql=[baseline,indexed(k)];for(let i=0;i<2;i++){const [plan]=await db.query('EXPLAIN '+sql[i],p[i]);console.log('EXPLAIN',k,i,JSON.stringify(plan));{const [actual]=await db.query('EXPLAIN ANALYZE '+sql[i],p[i]);const planText=JSON.stringify(actual);console.log('ACTUAL',k,i,planText);if(i===1&&canUseIndex(k)){for(const name of ['idx_ktc_worker_request','idx_ktc_gc_group','idx_ktc_mai_group'])assert.ok(planText.includes(name),'Missing access via '+name);if(!identity.version.includes('TiDB'))assert.doesNotMatch(planText,/rows=1[01][0-9]{3} loops=/,'Candidate scanned historical population');}}}
  const samples=[[],[]];for(let n=0;n<30;n++)for(const i of n%2?[1,0]:[0,1]){const t=process.hrtime.bigint();await db.query(sql[i],p[i]);samples[i].push(Number(process.hrtime.bigint()-t)/1e6);}console.log('READ_TIMINGS',k,JSON.stringify(samples.map(a=>({mean:a.reduce((x,y)=>x+y,0)/a.length,p95:a.slice().sort((x,y)=>x-y)[28]}))));
 }
 await writes('after-');
 await db.query('UPDATE production_reports_temp SET extra_data=? WHERE worker_id=1 AND client_request_id=?',[JSON.stringify({gc_group_request_id:'updated'}),'gc-1']);
 for(const k of ['updated','gc-only']){const [a]=await db.query(baseline,params(k)[0]);const [b]=await db.query(indexed(k),params(k)[1]);assert.deepEqual(b,a);assert.equal(a.length,1);}
 await db.query('CREATE TABLE request_locks (request_id VARCHAR(128) PRIMARY KEY)');
 const clients=await Promise.all(Array.from({length:8},()=>mysql.createConnection(options)));
 try{const result=await Promise.all(clients.map(async c=>{await c.query('SET FOREIGN_KEY_CHECKS=0');await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();try{await c.query("INSERT INTO request_locks VALUES ('race') ON DUPLICATE KEY UPDATE request_id=request_id");await c.query("SELECT request_id FROM request_locks WHERE request_id='race' FOR UPDATE");const [a]=await c.query(baseline,params('race')[0]);const [b]=await c.query(indexed('race'),params('race')[1]);assert.deepEqual(a,b);if(b.length){await c.rollback();return 'retry';}await c.query('INSERT INTO production_reports_temp ('+columns+') VALUES ?',[[row('race',{gc_group_request_id:'race'})]]);await c.commit();return 'created';}catch(e){await c.rollback();throw e;}}));assert.equal(result.filter(x=>x==='created').length,1);assert.equal(result.filter(x=>x==='retry').length,7);console.log('INDEX_CONCURRENT_PARITY',result);}finally{await Promise.all(clients.map(c=>c.end()));}
 console.log('TASK16B_THREE_INDEX_UNION_PARITY_PASS');
 }finally{await db.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
