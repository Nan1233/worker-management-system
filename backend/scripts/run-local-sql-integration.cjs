'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {localSqlIntegrationConfig,verifyScratchDatabase} = require('../tests/helpers/localSqlIntegrationConfig.cjs');
const files = ['gc-machine-time-integration.test.js','machine-lines-batch-sql.integration.test.js'];
async function main() {
  const config = localSqlIntegrationConfig();
  const mysql = require('mysql2');
  const pool = mysql.createPool(config);
  try { await verifyScratchDatabase(pool,config); }
  finally { await pool.promise().end(); }
  const output = fs.mkdtempSync(path.join(os.tmpdir(),'ktc-local-sql-integration-'));
  const env = {PATH:process.env.PATH,Path:process.env.Path,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,NODE_ENV:'test',KTC_IT_ALLOW_LOCAL_SQL:'YES',KTC_IT_MYSQL_HOST:config.host,KTC_IT_MYSQL_PORT:String(config.port),KTC_IT_MYSQL_DATABASE:config.database,KTC_IT_MYSQL_USER:config.user,KTC_IT_MYSQL_PASSWORD:config.password,KTC_GC_TEST_MONTH:'2026-09'};
  for(const k of Object.keys(env)) if(env[k]===undefined) delete env[k];
  const results=[];
  for(const file of files) {
    const run=spawnSync(process.execPath,['--require',path.join(__dirname,'unit-test-network-guard.cjs'),'--test','--test-reporter=tap','--test-timeout=60000',path.join(__dirname,'../tests',file)],{env,cwd:path.resolve(__dirname,'..'),encoding:'utf8',timeout:90000,windowsHide:true,maxBuffer:8*1024*1024});
    const stdout=run.stdout||'';
    fs.writeFileSync(path.join(output,file+'.log'),stdout+'\n'+(run.stderr||''));
    const counts={};
    for(const key of ['tests','pass','fail','cancelled','skipped','todo']) {
      const m=stdout.match(new RegExp('^# '+key+' (\\d+)\\s*$','m'));
      counts[key]=m?Number(m[1]):null;
    }
    const ok=run.status===0&&!run.error&&counts.tests>0&&counts.pass===counts.tests&&['fail','cancelled','skipped','todo'].every(k=>counts[k]===0);
    results.push({file,ok,status:run.status,...counts});
    console.log(file+' ... '+(ok?'PASS':'FAIL'));
  }
  fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify(results,null,2));
  console.log('Logs: '+output);
  if(results.some(r=>!r.ok))process.exitCode=1;
}
main().catch(error=>{console.error('Local SQL integration refused or failed:',error.code||error.message);process.exitCode=1;});
