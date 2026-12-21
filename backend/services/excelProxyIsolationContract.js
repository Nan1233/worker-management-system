'use strict';
const { createHmac, createHash, timingSafeEqual } = require('node:crypto');
const ERROR_CODES = Object.freeze({CONFIG:'EXCEL_TARGET_NOT_CONFIGURED',MISMATCH:'EXCEL_TARGET_ENV_MISMATCH',AUTH:'EXCEL_PROXY_AUTH_FAILED'});
const fail=(code)=>Object.assign(new Error(code),{code,status:code===ERROR_CODES.AUTH?403:503});
const allowedPaths=new Set(['/reports/export-excel/render-proxy','/reports/export-excel/process/render-proxy']);
function resolveTarget(env=process.env){
 const environment=String(env.KTC_ENVIRONMENT||'').trim();
 if(!['test','production'].includes(environment)) throw fail(ERROR_CODES.MISMATCH);
 const raw=String(env.KTC_RENDER_API_BASE_URL||'').trim();
 const host=String(env.KTC_EXCEL_RENDER_ALLOWED_HOST||'').trim().toLowerCase();
 if(!raw||!host) throw fail(ERROR_CODES.CONFIG);
 let url;try{url=new URL(raw)}catch{throw fail(ERROR_CODES.MISMATCH)}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/api'||url.hostname.toLowerCase()!==host||url.port||url.href!==url.origin+'/api')throw fail(ERROR_CODES.MISMATCH);
 // A hostname must explicitly carry the deployment identity; never accept the historical shared Render endpoint.
 if(!url.hostname.toLowerCase().includes(environment==='test'?'test':'prod'))throw fail(ERROR_CODES.MISMATCH);
 if(!String(env.KTC_EXCEL_PROXY_SHARED_SECRET||'').trim()||String(env.KTC_EXCEL_PROXY_SHARED_SECRET).length<32)throw fail(ERROR_CODES.CONFIG);
 return url.origin+'/api';
}
function payload(method,path,body,timestamp,environment){
 return [method,path,timestamp,environment,createHash('sha256').update(body).digest('hex')].join('\n');
}
function sign(method,path,body,timestamp,env=process.env){
 if(!allowedPaths.has(path))throw fail(ERROR_CODES.AUTH);
 return createHmac('sha256',String(env.KTC_EXCEL_PROXY_SHARED_SECRET||'')).update(payload(method,path,body,timestamp,String(env.KTC_ENVIRONMENT||''))).digest('hex');
}
function verify(req,path,env=process.env,now=Date.now()){
 if(!allowedPaths.has(path))throw fail(ERROR_CODES.AUTH);
 const environment=String(env.KTC_ENVIRONMENT||'');
 if(!['test','production'].includes(environment))throw fail(ERROR_CODES.AUTH);
 if(environment==='test'&&String(env.DB_NAME||'')!=='worker_management_test')throw fail(ERROR_CODES.AUTH);
 const secret=String(env.KTC_EXCEL_PROXY_SHARED_SECRET||'');
 const stamp=String(req.get('X-KTC-Excel-Timestamp')||'');
 const supplied=String(req.get('X-KTC-Excel-Signature')||'');
 if(secret.length<32||!/^\d{13}$/.test(stamp)||Math.abs(now-Number(stamp))>60000||! /^[a-f0-9]{64}$/.test(supplied))throw fail(ERROR_CODES.AUTH);
 const body=JSON.stringify(req.body||{});
 const expected=sign('POST',path,body,stamp,env);
 if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(supplied,'hex')))throw fail(ERROR_CODES.AUTH);
 return true;
}
module.exports={resolveTarget,sign,verify,ERROR_CODES};
