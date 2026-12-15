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
  // MySQL may escape underscores in database-level grant patterns.
  // Require literal schema scope, not a wildcard match or broader privileges.
  const scopes=grants.map(row=>{
    const statement=String(Object.values(row)[0]);
    const match=/^GRANT (.+?) ON (.+?) TO /i.exec(statement);
    assert.ok(match,'unexpected grant statement type');
    return {privileges:match[1].toUpperCase(),scope:match[2].replaceAll('`','').replace(/\\_/g,'_')};
  });
  assert.ok(scopes.every(g=>g.scope===target.database+'.*'||(g.scope==='*.*'&&g.privileges==='USAGE')), 'unexpected grant scope');
  assert.ok(scopes.some(g=>g.scope===target.database+'.*'&&g.privileges==='ALL PRIVILEGES'), 'expected existing fixture schema grant: '+JSON.stringify(scopes));
  console.log('TASK17_E2E02_DISPOSABLE_PREFLIGHT_PASS');
 }finally{await db.end();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
