'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parameters,TABLES}=require('../scripts/migrateMainWeekToTest.cjs');
const env={
  KTC_MIGRATE_SOURCE_URL:'mysql://readonly:secret@main.example/worker_management',
  KTC_MIGRATE_TARGET_URL:'mysql://testwriter:secret@test.example/worker_management_test'
};
test('seven-day 15-21 December dry run is read-only by default',()=>{
  const p=parameters(['--from=2026-12-15','--to=2026-12-21'],env);
  assert.equal(p.apply,false);assert.equal(p.to,'2026-12-21');
});
test('reject any MAIN/TEST database name crossover',()=>{
  assert.throws(()=>parameters(['--from=2026-12-15','--to=2026-12-21'],{...env,KTC_MIGRATE_SOURCE_URL:env.KTC_MIGRATE_TARGET_URL}),/worker_management/);
  assert.throws(()=>parameters(['--from=2026-12-15','--to=2026-12-21'],{...env,KTC_MIGRATE_TARGET_URL:env.KTC_MIGRATE_SOURCE_URL}),/worker_management_test/);
});
test('reject ranges exceeding 7 days, invalid dates and reverse ranges',()=>{
  for(const [a,b] of [['2026-12-14','2026-12-21'],['2026-12-21','2026-12-15'],['2026-02-30','2026-03-01']]){
    assert.throws(()=>parameters(['--from='+a,'--to='+b],env));
  }
});
test('apply always requires explicit TEST-only approval',()=>{
  assert.throws(()=>parameters(['--from=2026-12-15','--to=2026-12-21','--apply'],env),/approval/);
  assert.equal(parameters(['--from=2026-12-15','--to=2026-12-21','--apply'],{...env,KTC_MIGRATE_APPROVE:'MAIN_READONLY_TO_TEST_ONLY'}).apply,true);
});
test('plans include workers, managers, permissions and detailed production evidence',()=>{
  for(const t of ['users','workers','manager_processes','worker_processes','processes','production_reports',
  'production_report_machine_lines','production_report_defects','production_report_deductions',
  'production_report_machine_defects','production_report_snapshots','machine_production_events']){
    assert.ok(TABLES.includes(t),t);
  }
});
