'use strict';
const mysql=require('../../backend/node_modules/mysql2/promise');
const bcrypt=require('../../backend/node_modules/bcrypt');
const fs=require('node:fs');
const crypto=require('node:crypto');
async function main(){
 if(process.env.KTC_RUNTIME_ENV_CLASS!=='STAGING'||process.env.DB_HOST!=='127.0.0.1'||process.env.DB_NAME!=='worker_management_staging_local')throw Error('Unsafe fixture destination');
 const db=await mysql.createConnection({host:'127.0.0.1',port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});
 try{
 const [[marker]]=await db.query("SELECT purpose FROM ktc_integration_marker WHERE id=1");
 if(marker?.purpose!=='DISPOSABLE_SYNTHETIC_TEST_ONLY')throw Error('Missing isolation marker');
 const password=crypto.randomBytes(24).toString('hex'),hash=await bcrypt.hash(password,10);
 const codes=['GC','MAI','DO','K1','K2','CAN','EP','XLBV','SX3','CVK'];
 await db.beginTransaction();
 for(const code of codes)await db.execute("INSERT INTO processes(process_code,process_name) VALUES(?,?)",[code,'Synthetic '+code]);
 const [processes]=await db.query('SELECT id,process_code FROM processes ORDER BY id');
 const workers=[],admins=[];
 for(let i=1;i<=420;i++){
 const role=i<=400?'worker':'admin',username='synthetic_load_'+i;
 const [u]=await db.execute('INSERT INTO users(username,password,full_name,role) VALUES(?,?,?,?)',[username,hash,'Synthetic '+i,role]);
 if(role==='admin'){admins.push({username,password});continue;}
 const code=String(800000+i);
 const [w]=await db.execute('INSERT INTO workers(user_id,worker_code) VALUES(?,?)',[u.insertId,code]);
 const proc=processes[(i-1)%processes.length];
 await db.execute('INSERT INTO worker_processes(worker_id,process_id) VALUES(?,?)',[w.insertId,proc.id]);
 workers.push({username:code,workerId:w.insertId,processId:proc.id});
 }
 for(let i=0;i<619;i++){
 const w=workers[i%workers.length];
 await db.execute("INSERT INTO production_reports(worker_id,process_id,work_date,shift,operation_mode,product_name,total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,actual_output,tt_ok,tt_ng,status) VALUES(?,?,'2026-12-01','A','PRODUCT','SYNTHETIC',8,7.5,.5,100,100,700,700,0,'approved')",[w.workerId,w.processId]);
 }
 await db.commit();
 const [volumes]=await db.query("SELECT p.process_code AS code, COUNT(*) AS reportCount FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE r.status='approved' AND r.work_date >= '2026-12-01' AND r.work_date < '2027-01-01' GROUP BY p.process_code ORDER BY reportCount, p.process_code");
 const out=process.argv[2];if(!out)throw Error('Private fixture output path required');
 fs.writeFileSync(out,JSON.stringify({date:'2026-12-01',workers,admins,volumes:volumes.map(v=>({code:v.code,reportCount:Number(v.reportCount)}))}),{flag:'wx',mode:0o600});
 console.log('Seeded 400 workers, 20 admins, 619 reports, 10 processes');
 }catch(e){await db.rollback();throw e;}finally{await db.end();}
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
