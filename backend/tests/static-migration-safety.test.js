const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {audit,classify}=require('../scripts/staticMigrationSafety.cjs');
test('reviewed historical inventory is not an execution sequence',()=>{
 const r=audit(path.join(__dirname,'../migrations'));
 assert.equal(r.manifestEntries,44);
 assert.equal(r.present,9);
 assert.equal(r.historicalMissing.length,37);
 assert.ok(r.classifications.every(x=>x.execution==='OPERATOR_ONLY'));
});
test('guarded and replay sensitive DDL differ',()=>{
 assert.deepEqual(classify('ALTER TABLE t ADD COLUMN IF NOT EXISTS c INT;'),['guarded-add']);
 assert.deepEqual(classify('ALTER TABLE t ADD COLUMN c INT;'),['replay-sensitive']);
 assert.deepEqual(classify('ALTER TABLE t MODIFY COLUMN c INT;'),['modify-precondition']);
});
test('destructive and manual dynamic statements',()=>{
 assert.deepEqual(classify('DROP TABLE IF EXISTS t;'),['destructive']);
 assert.deepEqual(classify("-- MANUAL ONLY\nSET @s='DROP TABLE t'; PREPARE s FROM @s; EXECUTE s;"),['manual-dynamic']);
 assert.deepEqual(classify('EXECUTE s;'),['unclassified']);
});
test('comments strings and quoted identifiers are not commands',()=>{
 assert.deepEqual(classify("/* DROP TABLE t; */ CREATE TABLE IF NOT EXISTS `DROP` (c VARCHAR(40) DEFAULT 'DROP TABLE t;');"),['guarded-create']);
});
test('malformed or unknown input cannot silently pass',()=>{
 assert.throws(()=>classify("SELECT 'oops;"));
 assert.throws(()=>classify('/* unfinished'));
 assert.throws(()=>classify('/*! DROP TABLE t */;'));
 assert.throws(()=>classify('DROP TABLE t'));
 assert.deepEqual(classify('RENAME TABLE t TO u;'),['unclassified']);
});
