'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const mysql=require('mysql2/promise');
const express=require('express');
const jwt=require('jsonwebtoken');
test('production template router auth scope and flag cycle with disposable MySQL fixture',async()=>{
 const db=await mysql.createConnection({host:'127.0.0.1',port:33306,user:'c08',password:'c08_fixture_only',database:'c08_disposable',multipleStatements:true});
 const secret=require('node:crypto').randomBytes(32).toString('hex');
 const sid='12345678-1234-1234-1234-123456789abc';
 await db.query("CREATE TABLE users(id INTEGER,username TEXT,role TEXT,status TEXT); CREATE TABLE workers(id INTEGER,user_id INTEGER,status TEXT); CREATE TABLE user_sessions(id INTEGER,user_id INTEGER,family_id TEXT,revoked_at TEXT,consumed_at TEXT,expires_at TEXT); CREATE TABLE manager_processes(manager_id INTEGER,process_id INTEGER); CREATE TABLE role_permission_overrides(role TEXT,permission_code TEXT,allowed INTEGER); CREATE TABLE user_permission_overrides(user_id INTEGER,permission_code TEXT,allowed INTEGER); INSERT INTO users VALUES (7,'fixture','admin_ops','active'),(8,'worker','worker','active'); INSERT INTO workers VALUES(8,8,'active'); INSERT INTO manager_processes VALUES(7,1); INSERT INTO role_permission_overrides VALUES('admin_ops','REPORT_EXPORT',1);");
 for(const id of [7,8])await db.query('INSERT INTO user_sessions VALUES(?,?,?,NULL,NULL,?)',[id,id,sid,'2099-01-01']);
 const dbPath=require.resolve('../config/db');
 const old=require.cache[dbPath],oldSecret=process.env.JWT_SECRET,oldFlag=process.env.KTC_BROWSER_V6_EXCEL_ENABLED;
 require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{promise:()=>db}};
 process.env.JWT_SECRET=secret;
 await db.query("CREATE TABLE processes(id INTEGER,process_code TEXT); INSERT INTO processes VALUES(1,'GC'),(2,'MAI');");
 await db.query("CREATE TABLE production_reports(id INTEGER,process_id INTEGER,status VARCHAR(20),work_date DATE); INSERT INTO production_reports VALUES(101,1,'approved','2026-11-10'),(102,1,'pending','2026-11-10'),(103,1,'rejected','2026-11-10'),(104,2,'approved','2026-11-10'),(105,1,'approved','2026-10-10');");
 const controllerPath=require.resolve('../controllers/companyExcelDataController');
 require.cache[controllerPath]={id:controllerPath,filename:controllerPath,loaded:true,exports:{get:(req,res)=>res.sendStatus(501),_buildCompanyData:async(month,actor,codes)=>{const code=codes[0];const [[p]]=await db.query('SELECT id FROM processes WHERE process_code=?',[code]);const [reports]=await db.query("SELECT id,process_id,status FROM production_reports WHERE process_id=? AND status='approved' AND DATE_FORMAT(work_date,'%Y-%m')=? ORDER BY id",[p.id,month]);return {yearMonth:month,dataSource:'tidb.production_reports.approved',partialProcessData:true,selectedProcessCodes:codes,processes:{[code]:{processId:p.id,reports}}};}}};
 globalThis.__KTC_PRIVATE_V6_TEMPLATES={'Workbook1.xlsx':require('node:fs').readFileSync(require('node:path').join(__dirname,'../templates/Workbook1.xlsx'))};
 const app=express();app.use(express.json());
 app.use(require('../routes/reportExportRoutes'));
 app.use((e,req,res,next)=>res.status(e.statusCode||500).json({code:e.code}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
 const token=id=>jwt.sign({id,sid,role:'admin'},secret,{algorithm:'HS256'});
 const post=async(id,processId)=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/export-excel/browser-v6/template',{method:'POST',headers:{'Content-Type':'application/json',...(id?{Authorization:'Bearer '+token(id)}:{})},body:JSON.stringify({processId,name:'Workbook1.xlsx'})});await r.arrayBuffer();return r.status;};
 const dataPost=async(id,processId)=>fetch('http://127.0.0.1:'+server.address().port+'/export-excel/browser-v6/data',{method:'POST',headers:{'Content-Type':'application/json',...(id?{Authorization:'Bearer '+token(id)}:{})},body:JSON.stringify({processId,yearMonth:'2026-11'})});
 assert.equal((await dataPost(null,1)).status,401);
 assert.equal(await post(null,1),401);
 process.env.KTC_BROWSER_V6_EXCEL_ENABLED='false';assert.equal(await post(7,1),503);assert.equal((await dataPost(7,1)).status,503);
 process.env.KTC_BROWSER_V6_EXCEL_ENABLED='true';assert.equal(await post(7,1),200);assert.equal(await post(7,2),403);assert.equal(await post(8,1),403);
 const response=await dataPost(7,1);assert.equal(response.status,200);const body=await response.json();assert.deepEqual(Object.keys(body.data.processes),['GC']);assert.deepEqual(body.data.processes.GC.reports.map(r=>r.id),[101]);assert.equal((await dataPost(7,2)).status,403);assert.equal((await dataPost(8,1)).status,403);
 await db.query("UPDATE user_sessions SET revoked_at='2026-01-01' WHERE user_id=7");assert.equal(await post(7,1),401);
 await db.query("UPDATE user_sessions SET revoked_at=NULL WHERE user_id=7");
 process.env.KTC_BROWSER_V6_EXCEL_ENABLED='false';assert.equal(await post(7,1),503);assert.equal((await dataPost(7,1)).status,503);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));await db.end();if(old)require.cache[dbPath]=old;else delete require.cache[dbPath];if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;if(oldFlag===undefined)delete process.env.KTC_BROWSER_V6_EXCEL_ENABLED;else process.env.KTC_BROWSER_V6_EXCEL_ENABLED=oldFlag;}
});
