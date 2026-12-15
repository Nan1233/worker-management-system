'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const desktop=path.resolve(__dirname,'..'),shared=path.resolve(desktop,'../shared');
const names=['xlbvSavedSummary.cjs','xlbvMappingCandidate.cjs','xlbvWorkbookSheets.cjs','xlbvWorkbookArithmetic.cjs'];
test('both desktop package configurations include complete XLBV dependency closure',()=>{
 for(const cfg of [require('../package.json').build,require('../electron-builder.task18.json')]){
 const entry=cfg.extraResources.find(x=>x.from==='../shared'&&x.to==='shared');assert.ok(entry);
 for(const n of names){assert.ok(entry.filter.includes(n),n);assert.ok(fs.statSync(path.join(shared,n)).isFile());}
 }
});
test('original Excel adapter loads from isolated packaged resource layout without repository fallback',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-shared-test-'));
 try{
 const resources=path.join(root,'resources'),electron=path.join(resources,'app','electron');fs.mkdirSync(electron,{recursive:true});fs.mkdirSync(path.join(resources,'shared'));
 for(const n of names)fs.copyFileSync(path.join(shared,n),path.join(resources,'shared',n));
 const entry=path.join(electron,'originalProcessExcelTemplate.cjs');fs.copyFileSync(path.join(desktop,'electron','originalProcessExcelTemplate.cjs'),entry);
 // This adapter has no external top-level dependency beyond builtins and shared modules.
 const child=spawnSync(process.execPath,['-e','process.resourcesPath=process.argv[1];require(process.argv[2]);',resources,entry],{encoding:'utf8'});
 assert.equal(child.status,0,child.stderr);assert.equal(child.error,undefined);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
