'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseLog,summarize}=require('../scripts/analyze-field-excel-timing.cjs');
const date='2026-12-01',base=Date.parse('2026-12-04T03:00:00Z');
const options={date,scope:'ALL',users:2,rounds:3};
function row(station,id,start,elapsed,success=true){return {station,id,date,scope:'ALL',startMs:base+start,endMs:base+start+elapsed,elapsedMs:elapsed,success,primarySavedCount:11,mirrorSavedCount:11,mirrorErrorCount:0};}
function line(event,at,d){return '['+new Date(base+at).toISOString()+'] [INFO] '+event+' '+JSON.stringify(d);}
test('correlates request and finish and retains local and mirror counts',()=>{const d={requestId:'a',date,scope:'month',processCodes:null};const p=parseLog([line('MANUAL_EXCEL_SYNC_REQUESTED',0,d),line('MANUAL_EXCEL_SYNC_FINISHED',1000,{...d,elapsedMs:1000,success:true,primarySavedCount:11,mirrorSavedCount:11,mirrorErrorCount:0})].join('\n'),'pc1');assert.equal(p.rows.length,1);assert.equal(p.rows[0].elapsedMs,1000);assert.equal(p.rows[0].mirrorSavedCount,11);assert.equal(p.unfinished,0);});
test('reports unfinished request',()=>{const p=parseLog(line('MANUAL_EXCEL_SYNC_REQUESTED',0,{requestId:'a',date,scope:'month',processCodes:null}),'pc1');assert.equal(p.unfinished,1);});
test('MAX across three valid concurrent rounds',()=>{const rows=[row('a','1',0,1000),row('b','2',50,2000),row('a','3',20000,3000),row('b','4',20100,4000),row('a','5',40000,5000),row('b','6',40100,6000)];const x=summarize(rows,options);assert.equal(x.complete,true);assert.equal(x.maxMs,6000);assert.equal(x.validRounds,3);});
test('rejects same station counted twice',()=>{const x=summarize([row('a','1',0,1000),row('a','2',50,2000)],{...options,rounds:1});assert.equal(x.complete,false);assert.equal(x.validRounds,0);});
test('rejects nonoverlapping attempts',()=>{const x=summarize([row('a','1',0,100),row('b','2',500,100)],{...options,rounds:1});assert.equal(x.complete,false);});
test('failed export is not counted as completed round',()=>{const x=summarize([row('a','1',0,1000),row('b','2',50,2000,false)],{...options,rounds:1});assert.equal(x.complete,false);assert.equal(x.results[0].failed,1);});
