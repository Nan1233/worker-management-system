const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const Module=require('node:module');
const file=path.join(__dirname,'../src/pages/manager/monthlyProcessBreakdowns.ts');
const loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(path.dirname(file));
loaded._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);
const {monthlyProcessBreakdowns}=loaded.exports;
test('manager worker monthly performance consumes independent server process scores',()=>{
 const row=(process_code,percent,score,worker_code='SYNTH')=>({process_code,percent,score,worker_code});
 const result=monthlyProcessBreakdowns({gc_monthly_summary:[row('GC',100,25)],mai_do_monthly_summary:[row('MAI',93.94,20),row('DO',100,25)],inspection_monthly_summary:[row('K1',95,20),row('K2',90,15),row('K1',null,null,'UNKNOWN'),row('K2',80,10,'SECOND'),row('K2',79.5,0,'THIRD'),row('K1',100,null,'NO-SCORE')]});
 assert.deepEqual(result.get('SYNTH'),['GC 100% (25 điểm)','Mài 93,94% (20 điểm)','Đo 100% (25 điểm)','Kiểm 1 95% (20 điểm)','Kiểm 2 90% (15 điểm)']);
 assert.equal(result.has('UNKNOWN'),false);assert.deepEqual(result.get('SECOND'),['Kiểm 2 80% (10 điểm)']);assert.deepEqual(result.get('THIRD'),['Kiểm 2 79,5% (0 điểm)']);assert.deepEqual(result.get('NO-SCORE'),['Kiểm 1 100%']);
 assert.equal(monthlyProcessBreakdowns({}).size,0);
 const source=fs.readFileSync(path.join(__dirname,'../src/pages/manager/Workers.tsx'),'utf8');
 assert.match(source,/monthlyProcessBreakdowns\(response\.data\)/);
 assert.match(source,/processBreakdown: parts\.join\(" · "\)/);
});

test('common monthly summaries render server percentages without inventing unavailable scores',()=>{
 const result=monthlyProcessBreakdowns({common_process_monthly_summary:[{worker_code:'SYNTH',process_code:'CAN',percent:42.666666,score:null},{worker_code:'SYNTH',process_code:'EP',percent:75,score:null}]});
 assert.deepEqual(result.get('SYNTH'),['Cán 42,67%','Ép 75%']);
});


test('CAN and EP confirmed scores are rendered as supplied by backend, including zero points',()=>{
 const result=monthlyProcessBreakdowns({common_process_monthly_summary:[{worker_code:'SYNTH',process_code:'CAN',percent:100,score:25},{worker_code:'SYNTH',process_code:'EP',percent:75,score:0},{worker_code:'SYNTH',process_code:'XLBV',percent:95,score:null},{worker_code:'NO-PLAN',process_code:'CAN',percent:null,score:null}]});
 assert.deepEqual(result.get('SYNTH'),['Cán 100% (25 điểm)','Ép 75% (0 điểm)','Xử lý bavia 95%']);
 assert.deepEqual(result.get('NO-PLAN'),['Cán — (chưa xác định điểm)']);
});
