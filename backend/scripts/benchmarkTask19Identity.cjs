'use strict';
const mysql=require('mysql2/promise');
const {performance}=require('node:perf_hooks');
const assert=require('node:assert/strict');
(async()=>{
 const connection=await mysql.createConnection({host:'127.0.0.1',port:3306,user:'root',database:'ktc_it_identity19'});
 try{
  const samples={A:[],B:[]},counts={A:0,B:0};
  async function sample(mode,record){
   const start=performance.now();let queries=0;
   if(mode==='B'){const [rows]=await connection.query('SELECT DATABASE() AS database_name');queries++;assert.equal(rows[0].database_name,'ktc_it_identity19');}
   await connection.query('SELECT 1 AS synthetic_read');queries++;
   if(record){samples[mode].push(performance.now()-start);counts[mode]+=queries;}
  }
  for(let i=0;i<50;i++){await sample('A',false);await sample('B',false);}
  for(let i=0;i<1200;i++){for(const mode of i%2?['B','A']:['A','B'])await sample(mode,true);}
  const result={};
  for(const mode of ['A','B']){const a=samples[mode].sort((x,y)=>x-y);const p=q=>a[Math.ceil(q*a.length)-1];result[mode]={samples:a.length,queries:counts[mode],p95_ms:p(.95),p99_ms:p(.99),max_ms:a.at(-1)};}
  console.log('TASK19_IDENTITY_AB',JSON.stringify(result));
 }finally{await connection.end();}
})().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
