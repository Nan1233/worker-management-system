const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
function guard(rows){
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../services/excelExportGuards.js'),'utf8'),{module,exports:module.exports,process:{env:{}},require:()=>({query:(sql,params,cb)=>cb(null,rows)})});
 return module.exports.assertReportVolume;
}
test('HT09 619 reports on same day across processes are allowed',async()=>{
 const result=await guard([{process_id:1,work_date:'2026-12-01',total:310},{process_id:2,work_date:'2026-12-01',total:309}])({yearMonth:'2026-12',processIds:[1,2],perProcess:true});
 assert.equal(result.monthlyCount,619);assert.equal(result.maxDailyCount,619);
});
test('HT09 one overloaded process still fails closed',async()=>{
 await assert.rejects(guard([{process_id:1,work_date:'2026-12-01',total:351},{process_id:2,work_date:'2026-12-01',total:1}])({yearMonth:'2026-12',processIds:[1,2],perProcess:true}),e=>e.statusCode===413&&e.code==='EXCEL_DAY_LIMIT');
});
test('HT09 aggregate monthly memory budget is preserved',async()=>{
 const rows=Array.from({length:20},(_,i)=>({process_id:i%2+1,work_date:'2026-12-'+String(Math.floor(i/2)+1).padStart(2,'0'),total:300}));
 await assert.rejects(guard(rows)({yearMonth:'2026-12',processIds:[1,2],perProcess:true}),e=>e.statusCode===413&&e.code==='EXCEL_MONTH_LIMIT');
});
test('HT09 single workbook limit remains unchanged',async()=>{
 await assert.rejects(guard([{work_date:'2026-12-01',total:351,monthly_total:351}])({yearMonth:'2026-12',processIds:[1],perProcess:true}),e=>e.statusCode===413&&e.code==='EXCEL_DAY_LIMIT');
});
