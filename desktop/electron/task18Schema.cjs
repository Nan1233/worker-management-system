'use strict';
// Only the dedicated synthetic database uses this migration. No live DB driver.
const assert=require('node:assert/strict');
function prepare(db,{existing,schema,phase}){
 const version=()=>db.prepare('PRAGMA user_version').get().user_version;
 if(!existing){
  assert.equal(schema,1);assert.equal(phase,'initial');
  db.exec('CREATE TABLE acceptance_semantics (id INTEGER PRIMARY KEY, score REAL, deduction REAL NOT NULL); INSERT INTO acceptance_semantics VALUES (1,NULL,0);');
 }
 if(version()>schema)throw Error('TASK18 downgrade requires verified restore');
 if(version()===1&&schema===2){
  assert.ok(['upgrade','failed-upgrade'].includes(phase));
  db.exec('BEGIN IMMEDIATE');
  try{
   db.exec('ALTER TABLE acceptance_semantics ADD COLUMN migration_tag TEXT; UPDATE acceptance_semantics SET migration_tag=\'v2\' WHERE id=1; PRAGMA user_version=2;');
   if(phase==='failed-upgrade')throw Error('TASK18_EXPECTED_MIGRATION_FAILURE');
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 assert.equal(version(),schema);
 const row=db.prepare('SELECT score,deduction FROM acceptance_semantics WHERE id=1').get();
 assert.equal(row.score,null);assert.equal(row.deduction,0);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM acceptance_semantics').get().n,1);
}
module.exports={prepare};
