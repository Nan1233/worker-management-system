'use strict';
const {resolveTarget,sign}=require('../services/excelProxyIsolationContract');
function createProxyHandler(path,code){
 return async(req,res,next)=>{
  try{
   const base=resolveTarget(process.env);
   const body=JSON.stringify(req.body||{});
   const timestamp=String(Date.now());
   const headers={
    Authorization:req.get('Authorization')||'',
    'Content-Type':'application/json',
    Accept:req.get('Accept')||'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/json',
    'X-KTC-Excel-Timestamp':timestamp,
    'X-KTC-Excel-Signature':sign('POST',path,body,timestamp,process.env)
   };
   const response=await fetch(base+path,{method:'POST',headers,body,redirect:'manual'});
   if(response.status>=300&&response.status<400)throw Object.assign(new Error('EXCEL_PROXY_REDIRECT_FORBIDDEN'),{code:'EXCEL_PROXY_REDIRECT_FORBIDDEN',status:502});
   const type=response.headers.get('content-type');
   if(type)res.setHeader('Content-Type',type);
   for(const h of ['content-disposition','content-length','cache-control','etag','x-ktc-excel-backend']){
    const value=response.headers.get(h);if(value)res.setHeader(h,value);
   }
   return res.status(response.status).send(Buffer.from(await response.arrayBuffer()));
  }catch(error){error.code=error.code||code;return next(error)}
 };
}
exports.exportGiaCongExcel=createProxyHandler('/reports/export-excel/render-proxy','KTC_EXCEL_RENDER_PROXY_FAILED');
exports.exportProcess=createProxyHandler('/reports/export-excel/process/render-proxy','KTC_PROCESS_EXCEL_RENDER_PROXY_FAILED');
