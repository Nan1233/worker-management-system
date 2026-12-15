'use strict';
const assert=require('node:assert/strict');
// MySQL SHOW GRANTS can escape underscores in schema identifiers.
// Only the exact fixture schema and global USAGE are permitted.
function assertFixtureGrants(statements,database){
 assert.match(database,/^ktc_it_[A-Za-z0-9_]+$/);
 assert.ok(Array.isArray(statements)&&statements.length>0,'missing grant statements');
 const scopes=statements.map(statement=>{
  const match=/^GRANT (.+?) ON (.+?) TO (.+)$/i.exec(statement);
  assert.ok(match,'unexpected grant statement type');
  assert.ok(!/\bWITH GRANT OPTION\b|\bWITH ADMIN OPTION\b/i.test(match[3]),'delegable privileges forbidden');
  const privileges=match[1].toUpperCase();
  const raw=match[2];
  if(raw==='*.*')return {privileges,scope:raw};
  const schema=/^`([A-Za-z0-9_\\]+)`\.\*$/.exec(raw);
  assert.ok(schema,'unexpected grant scope');
  const name=schema[1].replace(/\\_/g,'_');
  assert.equal(name,database,'unexpected grant scope');
  return {privileges,scope:name+'.*'};
 });
 assert.ok(scopes.every(g=>g.scope===database+'.*'||(g.scope==='*.*'&&g.privileges==='USAGE')),'unexpected global privileges');
 assert.ok(scopes.some(g=>g.scope===database+'.*'&&g.privileges==='ALL PRIVILEGES'),'expected existing fixture schema grant');
 return scopes;
}
module.exports={assertFixtureGrants};
