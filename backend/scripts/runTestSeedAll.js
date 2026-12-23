'use strict';
// TEST-only bounded seed launcher. One invocation advances checkpoints until
// completion or a safety stop. Never imported by the web server.
const {runOneTestSeedStep}=require('./runOneTestSeedStep');
async function runTestSeedAll(pool,env=process.env,{maxSteps=500}={}) {
  if(env.KTC_ENVIRONMENT!=='test'||env.DB_NAME!=='worker_management_test'||
     env.KTC_TEST_SEED_DATABASE!=='worker_management_test'||
     env.KTC_TEST_SEED_ENABLED!=='true'||(env.KTC_CLOUDFLARE_WORKER === 'true' || globalThis.__KTC_CLOUDFLARE_WORKER))
    throw new Error('TEST_SEED_ALL_IDENTITY_GUARD');
  // Check known blocking GC prerequisites before writing even the first worker.
  const c=await pool.getConnection();
  try {
    const [identity]=await c.query('SELECT DATABASE() AS name');
    if(identity.length!==1||identity[0].name!=='worker_management_test')throw new Error('TEST_SEED_ALL_DATABASE_MISMATCH');
    const [gc]=await c.query("SELECT COUNT(*) AS n FROM machines m JOIN processes p ON p.id=m.process_id WHERE p.process_code='GC' AND m.status='active' AND m.is_automatic=0 AND m.gc_work_type IN ('CUT','LONG')");
    if(Number(gc[0]?.n)!==Number(gc[0]?.n)||Number(gc[0]?.n)<1)throw new Error('TEST_SEED_GC_MACHINE_CLASSIFICATION_REQUIRED');
  }finally{c.release();}
  for(let i=0;i<maxSteps;i++){
    const result=await runOneTestSeedStep(pool,env);
    if(result.status==='completed')return {status:'completed',steps:i+1};
    if(result.status==='busy')throw new Error('TEST_SEED_ALL_LEASE_BUSY');
    if(result.status!=='partial')throw new Error('TEST_SEED_ALL_UNEXPECTED_STATUS');
  }
  throw new Error('TEST_SEED_ALL_STEP_LIMIT');
}
if(require.main===module){
  const db=require('../config/db');
  runTestSeedAll(db.promise()).then(result=>console.log(JSON.stringify(result)))
    .catch(error=>{console.error(JSON.stringify({status:'blocked',code:error.message}));process.exitCode=1;})
    .finally(()=>db.closePool());
}
module.exports={runTestSeedAll};
