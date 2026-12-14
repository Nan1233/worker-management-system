'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const source=path.resolve(__dirname,'../src/pages/worker/processValidationFocus.ts');
const compiled=ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const m={exports:{}};
new Function('exports','module',compiled)(m.exports,m);
const focus=m.exports.focusProcessValidationTarget;
test('CAN correction retains NG focus after draining all prior validation callbacks',()=>{
 const saved={document:global.document,window:global.window};
 let active=null;
 const timers=[];
 const field=(name,value)=>({name,value,isConnected:true,focus(){active=this;},scrollIntoView(){}});
 const ok=field('OK','12.345'),ng=field('NG','0'),machine=field('machine','E2ELIFEMCAN');
 const card={querySelector(selector){
   if(selector==='.machine-card-title-wrap div > span')return {textContent:machine.value};
   if(selector.includes(':invalid'))return ok.value==='12.345'?ok:null;
   if(selector.includes('machine-quantity-ok'))return ok;
   if(selector.includes('machine-quantity-ng'))return ng;
   if(selector.includes('machineNo'))return machine;
   return null;
 }};
 global.document={querySelectorAll:()=>[card],querySelector:selector=>card.querySelector(selector)};
 global.window={setTimeout(callback){timers.push(callback);return timers.length;}};
 try{
   focus('Máy E2ELIFEMCAN: OK và NG phải là kg không âm tối đa hai chữ số thập phân',true,()=>{},()=>{});
   ok.focus();ok.value='12.35';
   ng.focus();ng.value='0.15';
   while(timers.length)timers.shift()();
   assert.equal(active?.name,'NG','TASK16C_STALE_FOCUS_STOLE_NG');
   assert.equal(ok.value,'12.35');
   assert.equal(ng.value,'0.15');
   focus('Máy E2ELIFEMCAN: tổng chi tiết lỗi (0) phải bằng NG (0.15)',true,()=>{},()=>{});
   assert.equal(active?.name,'NG','NG mismatch must target NG');
 }finally{
   global.document=saved.document;global.window=saved.window;
 }
});
