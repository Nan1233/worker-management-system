'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
test('missing NG remains unavailable with either denominator',()=>{
 const {calculateProductionNgRate:f}=require('../domain/productionNgRate.cjs');
 for(const formula of ['NG_DIV_ENTERED_OUTPUT','NG_DIV_OK_PLUS_NG']){
  assert.equal(f({formula,enteredOutput:10,ok:10,allNg:null}),null);
  assert.equal(f({formula,enteredOutput:10,ok:10,allNg:0}),0);
 }
});
test('pagination refuses invalid page size rather than emitting Infinity',()=>{
 const {paginationMeta:f}=require('../utils/paginationMeta');
 for(const pageSize of [0,-1,NaN,Infinity,.5])assert.throws(()=>f({page:1,pageSize,total:10}),RangeError);
 assert.equal(f({page:1,pageSize:3,total:10}).total_pages,4);
});
