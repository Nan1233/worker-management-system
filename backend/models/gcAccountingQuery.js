'use strict';
// GC accounting is used by callback temp-report writers and promise approved-report
// writers. Never pass a callback to mysql2 PromiseConnection. The Cloudflare
// adapter accepts both signatures and returns a result tuple in promise mode.
async function query(executor,sql,params=[]){
 if(typeof executor?.query!=='function')throw new TypeError('Invalid GC accounting executor');
 if(executor.query.length<3){
  const result=await executor.query(sql,params);
  return Array.isArray(result)&&(result.length===2||(result.length===1&&Array.isArray(result[0])))?result[0]:result;
 }
 return require('./productionTempModelShared').query(executor,sql,params);
}
module.exports={query};
