'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {calculateRow,calculateMonthly}=require('../../shared/xlbvWorkbookArithmetic.cjs');
test('XLBV O/Q explicit workbook cells; missing inputs and zero denominator',()=>{
 assert.deepEqual(calculateRow({I:.5,L:4,rate:100,P:190}),{O:200,Q:.95});
 assert.deepEqual(calculateRow({I:0,L:4,rate:100,P:0}),{O:0,Q:null});
 for(const key of ['I','L','rate','P']){const row={I:.5,L:4,rate:100,P:190,[key]:null};assert.equal(calculateRow(row).Q,null);}
});
test('XLBV G4/H4 tiers and sum ratio; explicit tt scope only',()=>{
 for(const [P,score] of [[101,30],[100,25],[95,20],[90,15],[85,10],[80,10],[79,0]])assert.equal(calculateMonthly([{sheet:'tt',I:1,L:1,rate:100,P}]).H4,score);
 assert.deepEqual(calculateMonthly([{sheet:'tt',I:1,L:1,rate:100,P:90},{sheet:'tt',I:1,L:3,rate:100,P:300},{sheet:'BÊN NGOÀI',I:1,L:1,rate:100,P:999}]),{E4:400,F4:390,G4:.975,H4:25});
 assert.equal(calculateMonthly([{sheet:'tt',I:0,L:1,rate:100,P:0}]).H4,null);
 assert.equal(calculateMonthly([{sheet:'tt',I:null,L:1,rate:100,P:50}]).H4,null);
 assert.equal(calculateMonthly([{sheet:'unknown',I:1,L:1,rate:100,P:100}]).H4,null);
});
