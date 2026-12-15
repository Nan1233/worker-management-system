'use strict';
const assert=require('node:assert/strict');
const mysql=require('mysql2/promise');
const {validateTarget,verifyIdentity}=require('./disposableGuard.cjs');
(async()=>{
 const target=validateTarget(process.env);
 assert.equal(target.database,'ktc_it_e2e02');
 const db=await mysql.createConnection(target);
 try{
  const [[identity]]=await db.query('SELECT DATABASE() AS db, CURRENT_USER() AS account');
  assert.equal(identity.db,target.database);
  assert.match(identity.account,/^browser_fixture@/);
  // Bootstrap only an empty disposable schema via the existing guard;
  // do not grant privileges or change any other schema.
  assert.deepEqual(await verifyIdentity(db,target.database,true),[]);
  const [grants]=await db.query('SHOW GRANTS FOR CURRENT_USER()');
  const statements=grants.map(row=>String(Object.values(row)[0]));
  assert.ok(statements.some(line=>line.includes('ON `ktc_it_e2e02`.*')&&/GRANT ALL PRIVILEGES/.test(line)), 'expected existing fixture schema grant');
  assert.ok(statements.every(line=>/^GRANT USAGE ON \*\.\*/.test(line)||line.includes('ON `ktc_it_e2e02`.*')), 'unexpected grant scope');
  console.log('TASK17_E2E02_DISPOSABLE_PREFLIGHT_PASS');
 }finally{await db.end();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
