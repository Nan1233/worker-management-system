'use strict';
// Independent read-only verifier: no imports from application or harness.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
function verify(file,{schema,revision,identity}){
 assert.ok([1,2].includes(schema));assert.ok([0,2,3].includes(revision));
 const stat=fs.lstatSync(file);assert.ok(stat.isFile()&&!stat.isSymbolicLink());assert.equal(stat.nlink,1);
 const real=fs.realpathSync.native(file),absolute=path.resolve(file);assert.equal(process.platform==='win32'?real.toLowerCase():real,process.platform==='win32'?absolute.toLowerCase():absolute);
 for(const suffix of ['-wal','-shm','-journal']){try{fs.lstatSync(file+suffix);assert.fail('snapshot sidecar exists');}catch(e){if(e.code!=='ENOENT')throw e;}}
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  const scalar=q=>Object.values(db.prepare(q).get())[0];
  assert.equal(scalar('PRAGMA integrity_check'),'ok');assert.equal(scalar('PRAGMA user_version'),schema);
  assert.equal(scalar('SELECT COUNT(*) FROM acceptance_identity'),1);
  const id=scalar('SELECT id FROM acceptance_identity');assert.match(id,/^[a-f0-9-]{36}$/);if(identity)assert.equal(id,identity);
  assert.equal(scalar('SELECT COUNT(*) FROM synthetic_reports'),1);assert.equal(scalar('SELECT COUNT(*)-COUNT(DISTINCT id) FROM synthetic_reports'),0);
  const row=db.prepare('SELECT * FROM synthetic_reports').get();assert.equal(row.id,18001);assert.equal(row.output,190+revision);assert.equal(row.revision,revision);assert.equal(row.updated_at,new Date(Date.parse('2026-12-14T02:00:00Z')+revision*1000).toISOString());
  const mutations=db.prepare('SELECT * FROM synthetic_mutations ORDER BY seq').all();assert.equal(mutations.length,revision);
  mutations.forEach((m,i)=>{assert.equal(m.seq,i+1);assert.equal(m.report_id,18001);assert.equal(m.old_output,190+i);assert.equal(m.new_output,191+i);assert.equal(m.old_version,new Date(Date.parse('2026-12-14T02:00:00Z')+i*1000).toISOString());assert.equal(m.new_version,new Date(Date.parse(m.old_version)+1000).toISOString());});
  assert.equal(scalar('SELECT COUNT(*) FROM acceptance_semantics'),1);
  const semantics=db.prepare('SELECT *,typeof(score) AS score_type,typeof(deduction) AS deduction_type FROM acceptance_semantics').get();assert.equal(semantics.score,null);assert.equal(semantics.score_type,'null');assert.equal(semantics.deduction,0);assert.equal(semantics.deduction_type,'real');if(schema===2)assert.equal(semantics.migration_tag,'v2');
  return {identity:id,schema,revision,row,mutations,semantics,count:1,integrity:'ok',sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
 }finally{db.close();}
}
if(require.main===module){const [file,schema,revision,id]=process.argv.slice(2);console.log(JSON.stringify(verify(path.resolve(file),{schema:Number(schema),revision:Number(revision),identity:id||undefined}),null,2));}
module.exports={verify};
