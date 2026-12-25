'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {query}=require('../models/gcAccountingQuery');
test('GC accounting uses promise transaction executor without passing a callback',async()=>{
 const connection={query:async function(sql,params){assert.equal(arguments.length,2);assert.deepEqual(params,[42]);return [[{worker_total_hours:null}],[]];}};
 assert.deepEqual(await query(connection,'SELECT worker_total_hours',[42]),[{worker_total_hours:null}]);
});
test('GC accounting preserves promise update result metadata',async()=>{
 const connection={query:async()=>[{affectedRows:1},[]]};
 assert.deepEqual(await query(connection,'UPDATE gc_worker_report_groups SET group_version=group_version+1'),{affectedRows:1});
});
