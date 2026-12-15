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
 if(processes.length!==codes.length||codes.some(code=>!processes.some(p=>p.process_code===code)))throw Error('Incomplete synthetic process master');
 const workers=[],admins=[];
 for(let i=1;i<=420;i++){
 const role=i<=400?'worker':'admin',username='synthetic_load_'+i;
 const [u]=await db.execute('INSERT INTO users(username,password,full_name,role) VALUES(?,?,?,?)',[username,hash,'Synthetic '+i,role]);
 if(role==='admin'){admins.push({username,password});continue;}
 const code=String(800000+i);
 const [w]=await db.execute('INSERT INTO workers(user_id,worker_code) VALUES(?,?)',[u.insertId,code]);
 const proc=processes[(i-1)%processes.length];
 await db.execute('INSERT INTO worker_processes(worker_id,process_id) VALUES(?,?)',[w.insertId,proc.id]);
 // Worker login resolves worker_code; username is the users table identity.
 workers.push({username:code,workerId:w.insertId,processId:proc.id,userId:u.insertId});
 }
 const profile=process.env.KTC_FIXTURE_PROFILE||'baseline';
 if(!['baseline','heavy-year'].includes(profile))throw Error('Unknown fixture profile');
 const insert='INSERT INTO production_reports(worker_id,process_id,work_date,shift,operation_mode,product_name,total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,actual_output,tt_ok,tt_ng,status) VALUES ?';
 const makeRow=(w,date,shift)=>[w.workerId,w.processId,date,shift,'PRODUCT','SYNTHETIC',8,7.5,.5,100,100,700,700,0,'approved'];
 async function flush(rows){if(rows.length)await db.query(insert,[rows]);}
 if(profile==='baseline'){
  const rows=[];for(let i=0;i<619;i++)rows.push(makeRow(workers[i%workers.length],'2026-12-01','A'));
  await flush(rows);
 }else{
  for(let month=1;month<=12;month++){
   const count=month<=6?4000:5000;
   const days=new Date(Date.UTC(2026,month,0)).getUTCDate();
   const rows=[];
   for(const proc of processes){
    const group=workers.filter(w=>w.processId===proc.id);
    if(!group.length)throw Error('Missing workers for process');
    for(let i=0;i<count;i++){
     const day=1+(i%days);
     const date='2026-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
     rows.push(makeRow(group[Math.floor(i/days)%group.length],date,['A','B','C','D'][Math.floor(i/(days*group.length))%4]));
     if(rows.length===500){await flush(rows);rows.length=0;}
    }
   }
   await flush(rows);console.log('Seeded month '+month+' reports '+count*processes.length);
  }
 }
 await db.commit();
 const [counts]=await db.query("SELECT DATE_FORMAT(r.work_date,'%Y-%m') AS yearMonth,p.process_code AS code,COUNT(*) AS reportCount FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE r.status='approved' AND r.work_date >= '2026-01-01' AND r.work_date < '2027-01-01' GROUP BY yearMonth,p.process_code ORDER BY yearMonth,p.process_code");
 const months={};
 for(const v of counts)(months[v.yearMonth]??=[]).push({code:v.code,reportCount:Number(v.reportCount)});
 const volumes=months['2026-12']||[];
 const total=Object.values(months).flat().reduce((sum,v)=>sum+v.reportCount,0);
 if(total!==(profile==='heavy-year'?540000:619))throw Error('Fixture report count mismatch');
 if(profile==='heavy-year'){
  if(Object.keys(months).length!==12)throw Error('Incomplete year');
  for(const [ym,entries] of Object.entries(months))if(entries.length!==10||entries.some(v=>v.reportCount!==(Number(ym.slice(5))<=6?4000:5000)))throw Error('Month process count mismatch');
 }
 const out=process.argv[2];if(!out)throw Error('Private fixture output path required');
 fs.writeFileSync(out,JSON.stringify({date:'2026-12-01',workers,admins,profile,months,volumes,total}),{flag:'wx',mode:0o600});
 console.log('Seeded 400 workers, 20 admins, '+total+' reports, 10 processes');
 }catch(e){await db.rollback();throw e;}finally{await db.end();}
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
