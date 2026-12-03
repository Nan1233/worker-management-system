'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { localSqlIntegrationConfig, verifyScratchDatabase } = require('./helpers/localSqlIntegrationConfig.cjs');
const valid = {
  KTC_IT_ALLOW_LOCAL_SQL:'YES', KTC_IT_MYSQL_HOST:'127.0.0.1',
  KTC_IT_MYSQL_PORT:'33306', KTC_IT_MYSQL_DATABASE:'ktc_it_synthetic',
  KTC_IT_MYSQL_USER:'ktc_it_runner', KTC_IT_MYSQL_PASSWORD:'fake-test-password'
};
test('explicit scratch configuration is independent of production environment', () => {
  const config = localSqlIntegrationConfig({...valid,DB_HOST:'remote.invalid',DB_NAME:'production',TIDB_DATABASE_URL:'mysql://remote.invalid/production'});
  assert.deepEqual(config,{host:'127.0.0.1',port:33306,database:'ktc_it_synthetic',user:'ktc_it_runner',password:'fake-test-password',connectionLimit:2,connectTimeout:3000,multipleStatements:false});
});
for (const [key,value] of [
  ['KTC_IT_ALLOW_LOCAL_SQL',''],['KTC_IT_MYSQL_SOCKET','/tmp/mysql.sock'],
  ['KTC_IT_MYSQL_HOST','remote.invalid'],['KTC_IT_MYSQL_HOST','localhost'],
  ['KTC_IT_MYSQL_HOST','127.0.0.1:3306'],['KTC_IT_MYSQL_PORT',''],
  ['KTC_IT_MYSQL_PORT','65536'],['KTC_IT_MYSQL_PORT','3306.5'],
  ['KTC_IT_MYSQL_DATABASE','production'],['KTC_IT_MYSQL_DATABASE','ktc_it_'],
  ['KTC_IT_MYSQL_USER','root'],['KTC_IT_MYSQL_PASSWORD','']
]) {
  test('reject unsafe configuration '+key+'='+value,()=>assert.throws(()=>localSqlIntegrationConfig({...valid,[key]:value})));
}
function mockPool(responses) {
  const calls=[];
  return {calls,promise(){return {query:async(sql)=>{calls.push(sql);return [responses.shift()];}};}};
}
const identity = [{db:'ktc_it_synthetic',account:'ktc_it_runner@localhost'}];
const marker = [{purpose:'DISPOSABLE_SYNTHETIC_TEST_ONLY'}];
test('verified identity and marker allow scratch test',async()=>{
  const pool=mockPool([identity,marker]);
  await verifyScratchDatabase(pool,localSqlIntegrationConfig(valid));
  assert.equal(pool.calls.length,2);
  assert.ok(pool.calls.every(sql=>sql.startsWith('SELECT ')));
});
for (const [name,rows] of [
  ['wrong database',[{db:'production',account:'ktc_it_runner@localhost'}]],
  ['wrong account',[{db:'ktc_it_synthetic',account:'root@localhost'}]],
  ['empty identity',[]]
]) {
  test('reject '+name+' before checking marker',async()=>{
    const pool=mockPool([rows,marker]);
    await assert.rejects(verifyScratchDatabase(pool,localSqlIntegrationConfig(valid)));
    assert.equal(pool.calls.length,1);
  });
}
for (const [name,rows] of [['missing marker',[]],['wrong marker',[{purpose:'PRODUCTION'}]],['duplicate marker',[...marker,...marker]]]) {
  test('reject '+name,async()=>{
    const pool=mockPool([identity,rows]);
    await assert.rejects(verifyScratchDatabase(pool,localSqlIntegrationConfig(valid)));
    assert.equal(pool.calls.length,2);
  });
}
