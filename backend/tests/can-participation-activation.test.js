'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const modulePath=require.resolve('../domain/canParticipationActivation');
test('CAN activation is off by default and opt-in is restricted to test environment',()=>{
 for(const [NODE_ENV,KTC_TEST_CAN_PARTICIPATION,expected] of [['production','1',false],['development','1',false],['test','0',false],['test','1',true]]){
  const child=spawnSync(process.execPath,['-e','process.stdout.write(String(require('+JSON.stringify(modulePath)+').CAN_PARTICIPATION_WRITERS_READY))'],{encoding:'utf8',env:{...process.env,NODE_ENV,KTC_TEST_CAN_PARTICIPATION}});
  assert.equal(child.status,0,child.stderr);assert.equal(child.stdout,String(expected));
 }
});
