'use strict';
// Attach a second real backend to the already-initialized disposable database.
// Never call the schema initializer here: it would destroy the shared fixtures.
const {validateTarget,assertRuntime,verifyIdentity}=require('./disposableGuard.cjs');
const http=require('node:http');
(async()=>{
 const target=validateTarget(process.env);
 assertRuntime(process.env,target,globalThis);
 const mysql=require('mysql2/promise');
 const connection=await mysql.createConnection({host:target.host,port:target.port,user:target.user,password:target.password,database:target.database});
 try{await verifyIdentity(connection,target.database);}finally{await connection.end();}
 assertRuntime(process.env,target,globalThis);
 const app=require('../../server.js').app;
 const server=http.createServer(app);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 if(!process.send)throw new Error('IPC parent required');
 process.on('disconnect',()=>process.exit(0));
 process.send({pid:process.pid,url:'http://127.0.0.1:'+server.address().port});
})().catch(error=>{console.error('Disposable peer failed',error.code||error.name);process.exit(1);});
