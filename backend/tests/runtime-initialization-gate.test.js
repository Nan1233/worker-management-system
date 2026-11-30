'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createRuntimeInitializationGate} = require('../services/runtimeInitializationGate.cjs');
test('concurrent startup runs once; ready runtime is not initialized again', async()=>{
 const state={ready:false,initializing:false};let calls=0,release;
 const gate=createRuntimeInitializationGate(state,async()=>{calls++;await new Promise(r=>{release=r});state.ready=true;});
 const first=gate();
 assert.equal(state.initializing,true);
 assert.deepEqual(await Promise.all(Array.from({length:9},()=>gate())),Array(9).fill(false));
 assert.equal(calls,1); release();assert.equal(await first,true);
 assert.equal(state.initializing,false);assert.equal(await gate(),false);assert.equal(calls,1);
});
test('failed initialization unlocks gate for next attempt',async()=>{
 const state={ready:false,initializing:false};let calls=0;
 const gate=createRuntimeInitializationGate(state,async()=>{if(++calls===1)throw Error('temporary');state.ready=true;});
 await assert.rejects(gate(),/temporary/);assert.equal(state.initializing,false);
 assert.equal(await gate(),true);assert.equal(state.ready,true);assert.equal(calls,2);
});
