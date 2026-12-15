'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assertFixtureGrants}=require('./e2e02-grants.cjs');
const db='ktc_it_e2e02',account=" TO 'browser_fixture'@'%'";
const usage='GRANT USAGE ON *.*'+account;
const grant=scope=>'GRANT ALL PRIVILEGES ON '+scope+account;
const exact=grant('`ktc_it_e2e02`.*');
test('plain and escaped underscore fixture scope',()=>{
 for(const scope of ['`ktc_it_e2e02`.*','`ktc\\_it\\_e2e02`.*']){
  assert.deepEqual(assertFixtureGrants([usage,grant(scope)],db),[{privileges:'USAGE',scope:'*.*'},{privileges:'ALL PRIVILEGES',scope:db+'.*'}]);
 }
});
test('reject global privileges including mixed USAGE and SELECT',()=>{
 for(const p of ['ALL PRIVILEGES','SELECT','USAGE, SELECT','CREATE USER'])assert.throws(()=>assertFixtureGrants([exact,'GRANT '+p+' ON *.*'+account],db));
});
test('reject other schema, wildcard, table and malformed scopes',()=>{
 for(const scope of ['`worker_management`.*','`ktc_it_%`.*','`ktc_it_e2e03`.*','`ktc_it_e2e02`.production_reports','`ktc_it_e2e02`.`*`','`ktc_it_e2e02``.*'])assert.throws(()=>assertFixtureGrants([exact,grant(scope)],db));
});
test('reject missing required grant, roles and grant delegation',()=>{
 for(const grants of [[],[usage],[usage,'GRANT SELECT ON `ktc_it_e2e02`.*'+account],[exact,"GRANT 'admin_role'@'%'"+account],[exact+' WITH GRANT OPTION'],[exact+' WITH ADMIN OPTION']])assert.throws(()=>assertFixtureGrants(grants,db));
});
