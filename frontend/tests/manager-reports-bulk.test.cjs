'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const source=fs.readFileSync(path.join(__dirname,'../src/pages/manager/Reports.tsx'),'utf8');
const ast=ts.createSourceFile('Reports.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const nodes=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&['approveReportBatch','rejectReportBatch'].includes(n.name?.text));
assert.equal(nodes.length,2);
const compiled=ts.transpileModule(nodes.map(n=>n.getText(ast)).join('\n'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function load(approve,reject){return new Function('approveSelectedTempReports','rejectSelectedTempReports','describeApprovalError',compiled+'\nreturn {approveReportBatch,rejectReportBatch};')(approve,reject,(e,f)=>e.message||f);}
const rows=[{id:1,updated_at:'v1',worker_code:'0059',work_date:'2026-12-13'},{id:2,updated_at:null},{id:3,updated_at:'v3'}];
test('bulk approval preserves two in-flight limit, one request per report, version and per-item progress',async()=>{
 const calls=[],progress=[];let active=0,peak=0;
 const {approveReportBatch}=load(async items=>{calls.push(items);active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;if(items[0].id===1)throw Error('conflict');},null);
 const result=await approveReportBatch(rows,p=>progress.push(p));
 assert.equal(peak,2);assert.deepEqual(calls,rows.map(r=>[{id:r.id,expected_updated_at:r.updated_at}]));
 assert.deepEqual(result,{failedIds:[1],failures:['PR20261213-0059 (#1): conflict'],succeeded:2});
 assert.deepEqual(progress,[1,2,3].map(completed=>({completed,total:3})));
});
test('bulk rejection remains sequential, reads captured versions and keeps partial failures',async()=>{
 const calls=[];let active=0,peak=0;
 const {rejectReportBatch}=load(null,async(items,reason)=>{calls.push([items,reason]);active++;peak=Math.max(peak,active);await new Promise(resolve=>setImmediate(resolve));active--;if(items[0].id===2)throw {response:{data:{message:'stale'}}};});
 const versions=new Map([[1,'captured'],[3,'v3']]);
 assert.deepEqual(await rejectReportBatch(rows,'Sai ca',id=>versions.get(id)),{failedIds:[2],failures:['#2: stale'],succeeded:2});
 assert.equal(peak,1);assert.deepEqual(calls,rows.map(r=>[[{id:r.id,expected_updated_at:versions.get(r.id)??null}],'Sai ca']));
});
test('bulk actions retain original filter/page scope, detail fence, lock and version snapshots',()=>{
 assert.equal((source.match(/if \(selectionScopeRef\.current === selectionScope\) await load\(\);/g)||[]).length,3);
 assert.equal((source.match(/const selectionScope = selectionScopeRef\.current/g)||[]).length,3);
 for(const marker of ['selectionScopeRef.current = JSON.stringify([filterKey, page])','if (selectionScopeRef.current === selectionScope) setSelectedIds(failedIds)','detailRequestSeqRef.current === detailRequestSeq && approvedIds.includes(Number(detail.id)) && !failedIds.includes(Number(detail.id))','detailRequestSeqRef.current === detailRequestSeq && rejectedIds.includes(Number(detail.id)) && !failedIds.includes(Number(detail.id))','managerActionLockRef.current = true','rejectVersionsRef.current = new Map','rejectReportBatch(targets, reason, id => rejectVersionsRef.current.get(id))','approveReportBatch(targets, setBulkProgress)','filtersChanged && page !== 1','pageSize: 8','includeMeta: true','signal: controller.signal','if (!targets.length || bulkApproving || loading || error || managerActionLockRef.current) return','if (rejecting || loading || error || !rejectTargetIds.length || managerActionLockRef.current) return'])assert.ok(source.includes(marker),marker);
 console.log('TASK16_MANAGER_REPORTS_BULK_PARITY_PASS');
});
