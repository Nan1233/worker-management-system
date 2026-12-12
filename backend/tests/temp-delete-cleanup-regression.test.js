'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const fs=require('node:fs');
const path=require('node:path');
test('temp delete awaits release and retains committed result on cleanup rejection',async()=>{
 const file=path.resolve(__dirname,'../services/productionTempDeleteService.js');
 for(const fail of [false,true]){
  const events=[];
  const row={id:1,process_id:8,status:'pending',updated_at:'2026-12-01T00:00:00Z'};
  const connection={release:async()=>{await Promise.resolve();events.push('release');if(fail)throw Error('release failed');},destroy:async()=>events.push('destroy')};
  const deps={
   '../models/productionTempModelShared':{getConnection:async()=>connection,beginTransaction:async()=>events.push('begin'),commit:async()=>events.push('commit'),rollback:async()=>events.push('rollback')},
   '../models/productionTempDeleteModel':{lockReport:async()=>[row],findManagerScope:async()=>[{}],markDeleted:async()=>({affectedRows:1})},
   '../services/auditService':{loadTempReportSnapshot:async()=>row,createReportVersion:async()=>events.push('version'),logActivity:async()=>events.push('audit')}
  };
  const loaded=new Module(file,module);loaded.filename=file;loaded.require=id=>{assert.ok(deps[id],id);return deps[id];};loaded._compile(fs.readFileSync(file,'utf8'),file);
  assert.deepEqual(await loaded.exports.deleteTempReport(1,2,false,'test'),{id:1,status:'deleted'});
  assert.deepEqual(events,['begin','version','audit','commit','release',...(fail?['destroy']:[])]);
 }
});
