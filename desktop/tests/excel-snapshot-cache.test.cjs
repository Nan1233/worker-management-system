'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {snapshotKey,createSnapshotCache}=require('../electron/excelSnapshotCache.cjs');
const payload=()=>({dataSource:'tidb.production_reports.approved',yearMonth:'2026-12',processes:{GC:{reports:[{id:1,tt_ok:10,updated_at:'2026-12-01',deductions:[{hours:1}]}]}},formulaSettings:{rate:1}});
const key=(p=payload(),overrides={})=>snapshotKey({apiBaseUrl:'https://test.example/api',token:'session-a',date:'2026-12-01',payload:p,...overrides});
const built=n=>({processes:[{buffer:Buffer.alloc(n)}],summary:null});
test('identical approved snapshots hit; changes to quantities, details, formula settings, scope, token or API miss',()=>{
 const k=key();assert.equal(key(),k);
 for(const mutate of [p=>p.processes.GC.reports[0].tt_ok++,p=>p.processes.GC.reports[0].deductions[0].hours++,p=>p.formulaSettings.rate++,p=>p.partialProcessData=true]){const p=payload();mutate(p);assert.notEqual(key(p),k);}
 for(const overrides of [{token:'session-b'},{date:'2026-11-01'},{apiBaseUrl:'https://other.example/api'}])assert.notEqual(key(payload(),overrides),k);
 assert.equal(key(payload(),{token:''}),null);
 assert.equal(key({...payload(),dataSource:'unapproved'}),null);
});
test('cache enforces byte budget, LRU and logout clearing',()=>{
 const c=createSnapshotCache({maxBytes:10,maxEntries:2});
 assert.equal(c.put('a',built(4)),true);assert.equal(c.put('b',built(4)),true);
 assert.ok(c.get('a'));assert.equal(c.put('c',built(4)),true);assert.equal(c.get('b'),null);
 assert.deepEqual(c.stats(),{entries:2,bytes:8});
 assert.equal(c.put('large',built(11)),false);
 c.clear();assert.deepEqual(c.stats(),{entries:0,bytes:0});assert.equal(c.get('a'),null);
});
