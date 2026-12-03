'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {localSqlIntegrationConfig,verifyScratchDatabase} = require('../tests/helpers/localSqlIntegrationConfig.cjs');

async function main() {
  const config=localSqlIntegrationConfig();
  if(process.env.KTC_IT_ALLOW_FIXTURE_INIT!=='YES') throw new Error('Explicit fixture initialization permission required');
  const mysql=require('mysql2/promise');
  const conn=await mysql.createConnection(config);
  try {
    const [identity]=await conn.query('SELECT DATABASE() AS db, CURRENT_USER() AS account');
    if(identity.length!==1 || identity[0].db!==config.database || !String(identity[0].account).startsWith('ktc_it_runner@')) throw new Error('Unexpected database or account');
    const [tables]=await conn.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()');
    if(tables.length!==0) throw new Error('Refusing initialization: scratch database is not empty');
    const [routines]=await conn.query('SELECT ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=DATABASE()');
    if(routines.length!==0) throw new Error('Scratch database contains routines');
    const [events]=await conn.query('SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA=DATABASE()');
    if(events.length!==0) throw new Error('Scratch database contains events');
    const source=fs.readFileSync(path.join(__dirname,'../tests/fixtures/local-sql-synthetic-schema.sql'),'utf8');
    // Controlled static fixture, no dynamic user input. Reject any unsupported statement.
    const statements=source.replace(/^\s*--[^\n]*$/gm,'').split(';').map(x=>x.trim()).filter(Boolean);
    const allowedTables=new Set(['ktc_integration_marker','production_temp_machine_lines','production_temp_machine_defects','workers','processes','production_reports','production_report_machine_lines','machine_production_events']);
    const markerStatements=[];
    const regularStatements=[];
    for(const statement of statements) {
      const m=statement.match(/^(CREATE TABLE|INSERT INTO)\s+([a-z_]+)\s*[ (]/i);
      if(!m||!allowedTables.has(m[2])||/\b(?:DROP|TRUNCATE|DELETE|ALTER|GRANT|REVOKE|USE|UPDATE|CALL|OUTFILE|DUMPFILE)\b/i.test(statement)) throw new Error('Unsupported fixture statement');
      (m[2]==='ktc_integration_marker'?markerStatements:regularStatements).push(statement);
    }
    if(markerStatements.length!==2 || regularStatements.length!==12) throw new Error('Unexpected fixture statement count');
    // MySQL DDL implicitly commits. Write the completion marker LAST; partial fixture
    // initialization is not reusable and requires a fresh empty scratch database.
    for(const statement of [...regularStatements,...markerStatements]) await conn.query(statement);
    await verifyScratchDatabase({promise:()=>conn},config);
    console.log('Synthetic SQL fixture initialized: '+config.database);
  } finally { await conn.end(); }
}
main().catch(error=>{console.error('Fixture initialization refused or failed:',error.code||error.message);process.exitCode=1;});
