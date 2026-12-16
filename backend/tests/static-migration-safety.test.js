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

const fs=require('node:fs');
const os=require('node:os');
const source=path.join(__dirname,'../migrations');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-migration-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.cpSync(source,dir,{recursive:true});
 return dir;
}
test('listed and unlisted inventory and reviewed classifications',()=>{
 const r=audit(source);
 const m=JSON.parse(fs.readFileSync(path.join(source,'manifest.json'),'utf8'));
 assert.equal(r.classifications.filter(x=>m.migrations.includes(x.name)).length,7);
 assert.equal(r.classifications.filter(x=>!m.migrations.includes(x.name)).length,2);
 for(const [prefix,flag] of [['060','destructive'],['067','manual-dynamic'],['062','replay-sensitive'],['065','replay-sensitive'],['066','replay-sensitive'],['063','modify-precondition']]){
  assert.ok(r.classifications.find(x=>x.name.startsWith(prefix)).flags.includes(flag));
 }
 const sql=fs.readFileSync(path.join(source,'063_can_kg_quantity_precision.sql'),'utf8');
 assert.equal((sql.match(/^ALTER TABLE\b/gm)||[]).length,8);
 assert.equal((sql.match(/\bMODIFY COLUMN\b/g)||[]).length,12);
});
test('changed reviewed SQL fails closed even when classification stays the same',t=>{
 const dir=fixture(t);
 fs.appendFileSync(path.join(dir,'060_remove_product_aliases.sql'),'\n-- changed\n');
 assert.throws(()=>audit(dir),/unclassified change/);
});
test('unexpected new migration fails closed',t=>{
 const dir=fixture(t);
 fs.writeFileSync(path.join(dir,'068_new.sql'),'DROP TABLE t;');
 assert.throws(()=>audit(dir),/inventory/);
});
test('missing reviewed migration fails closed',t=>{
 const dir=fixture(t);
 fs.unlinkSync(path.join(dir,'066_gc_worker_group_version.sql'));
 assert.throws(()=>audit(dir),/inventory/);
});
test('duplicate or reordered historical metadata fails closed',t=>{
 const dir=fixture(t), p=path.join(dir,'manifest.json');
 const m=JSON.parse(fs.readFileSync(p,'utf8'));
 m.migrations[1]=m.migrations[0];
 fs.writeFileSync(p,JSON.stringify(m));
 assert.throws(()=>audit(dir),/manifest|duplicate/);
});
