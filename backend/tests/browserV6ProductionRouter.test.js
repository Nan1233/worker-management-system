'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const express=require('express');
const jwt=require('jsonwebtoken');
test('production template router auth scope and flag cycle with disposable SQL fixture',async()=>{
 const db=new DatabaseSync(':memory:');
 const secret=require('node:crypto').randomBytes(32).toString('hex');
 const sid='12345678-1234-1234-1234-123456789abc';
 db.function('DATABASE',()=> 'c08_disposable');
 db.function('NOW',()=> '2026-01-01');
 db.exec("ATTACH DATABASE ':memory:' AS information_schema; CREATE TABLE information_schema.tables(table_schema TEXT,table_name TEXT); INSERT INTO information_schema.tables VALUES ('c08_disposable','role_permission_overrides'),('c08_disposable','user_permission_overrides'); CREATE TABLE users(id INTEGER,username TEXT,role TEXT,status TEXT); CREATE TABLE workers(id INTEGER,user_id INTEGER,status TEXT); CREATE TABLE user_sessions(id INTEGER,user_id INTEGER,family_id TEXT,revoked_at TEXT,consumed_at TEXT,expires_at TEXT); CREATE TABLE manager_processes(manager_id INTEGER,process_id INTEGER); CREATE TABLE role_permission_overrides(role TEXT,permission_code TEXT,allowed INTEGER); CREATE TABLE user_permission_overrides(user_id INTEGER,permission_code TEXT,allowed INTEGER); INSERT INTO users VALUES (7,'fixture','admin_ops','active'),(8,'worker','worker','active'); INSERT INTO workers VALUES(8,8,'active'); INSERT INTO manager_processes VALUES(7,1); INSERT INTO role_permission_overrides VALUES('admin_ops','REPORT_EXPORT',1);");
 for(const id of [7,8])db.prepare('INSERT INTO user_sessions VALUES(?,?,?,NULL,NULL,?)').run(id,id,sid,'2099-01-01');
 const dbPath=require.resolve('../config/db');
 const old=require.cache[dbPath],oldSecret=process.env.JWT_SECRET,oldFlag=process.env.KTC_BROWSER_V6_EXCEL_ENABLED;
 require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{promise:()=>({query:async(sql,params=[])=>[db.prepare(sql).all(...params)]})}};
 process.env.JWT_SECRET=secret;
 db.exec("CREATE TABLE processes(id INTEGER,process_code TEXT); INSERT INTO processes VALUES(1,'GC'),(2,'MAI');");
 const controllerPath=require.resolve('../controllers/companyExcelDataController');
 require.cache[controllerPath]={id:controllerPath,filename:controllerPath,loaded:true,exports:{get:(req,res)=>res.sendStatus(501),_buildCompanyData:async()=>{throw Error('Data builder not exercised in template regression');}}};
 globalThis.__KTC_PRIVATE_V6_TEMPLATES={'Workbook1.xlsx':require('node:fs').readFileSync(require('node:path').join(__dirname,'../templates/Workbook1.xlsx'))};
 const app=express();app.use(express.json());
 app.use(require('../routes/reportExportRoutes'));
 app.use((e,req,res,next)=>res.status(e.statusCode||500).json({code:e.code}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
 const token=id=>jwt.sign({id,sid,role:'admin'},secret,{algorithm:'HS256'});
 const post=async(id,processId)=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/export-excel/browser-v6/template',{method:'POST',headers:{'Content-Type':'application/json',...(id?{Authorization:'Bearer '+token(id)}:{})},body:JSON.stringify({processId,name:'Workbook1.xlsx'})});await r.arrayBuffer();return r.status;};
 assert.equal(await post(null,1),401);
 process.env.KTC_BROWSER_V6_EXCEL_ENABLED='false';assert.equal(await post(7,1),503);
 process.env.KTC_BROWSER_V6_EXCEL_ENABLED='true';assert.equal(await post(7,1),200);assert.equal(await post(7,2),403);assert.equal(await post(8,1),403);
 db.exec("UPDATE user_sessions SET revoked_at='2026-01-01' WHERE user_id=7");assert.equal(await post(7,1),401);
 db.exec("UPDATE user_sessions SET revoked_at=NULL WHERE user_id=7");
 process.env.KTC_BROWSER_V6_EXCEL_ENABLED='false';assert.equal(await post(7,1),503);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));db.close();if(old)require.cache[dbPath]=old;else delete require.cache[dbPath];if(oldSecret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=oldSecret;if(oldFlag===undefined)delete process.env.KTC_BROWSER_V6_EXCEL_ENABLED;else process.env.KTC_BROWSER_V6_EXCEL_ENABLED=oldFlag;}
});
