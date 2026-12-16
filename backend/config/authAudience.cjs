'use strict';
function deploymentAudience(env=process.env){
 const environment=String(env.KTC_ENVIRONMENT||'').trim().toLowerCase();
 if(['test','main','production'].includes(environment)) return 'ktc-wms:'+environment;
 if(['local','development'].includes(environment) && env.NODE_ENV!=='production') return null;
 const error=new Error('Explicit deployment audience required');error.code='AUTH_ENVIRONMENT_INVALID';throw error;
}
function accessSignOptions(env=process.env){const audience=deploymentAudience(env);return audience?{audience}:{ };}
function accessVerifyOptions(env=process.env){return {algorithms:['HS256'],...accessSignOptions(env)};}
module.exports={deploymentAudience,accessSignOptions,accessVerifyOptions};
