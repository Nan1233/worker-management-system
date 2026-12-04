'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {summarize}=require('./summarize-field-desktop-excel.cjs');
const base=1796353200000;
function doc(station,round=0,overrides={}){
 const startAt=base+round*60000;
 return {kind:'real-electron-renderer-local-only',records:[{station,date:'2026-12-01',scope:'ALL',startAt,clickEpochMs:startAt+100,endEpochMs:startAt+1100,elapsedMs:1000,firstBusyMs:20,maxFrameGapMs:30,maxLongTaskMs:50,visibilityLost:false,state:'success',filesVerified:11,success:true,...overrides}]};
}
test('takes MAX of independent UI trials across three rounds',()=>{
 const docs=[0,1,2].flatMap(n=>[doc('A',n),doc('B',n,{elapsedMs:5000+n*1000,endEpochMs:base+n*60000+100+5000+n*1000,maxFrameGapMs:200+n})]);
 const [r]=summarize(docs,2,3);assert.equal(r.complete,true);assert.equal(r.maxElapsedMs,7000);assert.equal(r.maxFrameGapMs,202);assert.equal(r.validRounds,3);
});
test('rejects duplicate station in same round',()=>assert.equal(summarize([doc('A'),doc('A')],2,1)[0].complete,false));
test('rejects incomplete workbook output',()=>assert.equal(summarize([doc('A'),doc('B',0,{filesVerified:10})],2,1)[0].complete,false));
test('rejects hidden renderer',()=>assert.equal(summarize([doc('A'),doc('B',0,{visibilityLost:true})],2,1)[0].complete,false));
test('rejects late starts',()=>assert.equal(summarize([doc('A'),doc('B',0,{clickEpochMs:base+3000,endEpochMs:base+4000})],2,1)[0].complete,false));
test('rejects nonoverlapping requests even within permitted start window',()=>assert.equal(summarize([doc('A'),doc('B',0,{clickEpochMs:base+1500,endEpochMs:base+2500})],2,1)[0].complete,false));
test('rejects failed export',()=>assert.equal(summarize([doc('A'),doc('B',0,{success:false,state:'error'})],2,1)[0].complete,false));
test('rejects fewer than required rounds',()=>assert.equal(summarize([doc('A'),doc('B')],2,3)[0].complete,false));
test('unsupported long task measurement remains unknown',()=>assert.equal(summarize([doc('A'),doc('B',0,{maxLongTaskMs:null})],2,1)[0].maxLongTaskMs,null));
