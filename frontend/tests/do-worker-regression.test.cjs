'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const cache = new Map();
function load(filename) {
  if (!path.extname(filename)) filename = [filename+'.ts', filename+'.js'].find(f=>fs.existsSync(f));
  if (!filename) throw new Error('Missing test module');
  if (cache.has(filename)) return cache.get(filename).exports;
  const mod = {exports:{}};
  cache.set(filename, mod);
  const code = ts.transpileModule(fs.readFileSync(filename,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require:(p)=>load(path.resolve(path.dirname(filename),p))},{filename});
  return mod.exports;
}
const root = path.join(__dirname,'../src/pages/worker');
const {validateMachineLines}=load(path.join(root,'processPageValidation.ts'));
const {getFullProductCode}=load(path.join(root,'productSuggestionRules.ts'));
const {buildProductionReportPayloads}=load(path.join(root,'processReportSubmission.ts'));
const line=(patch={})=>({machineCode:'',productCode:'6270',hours:'2',minutes:'20',okQuantity:'804',ngQuantity:'38',defects:{a:'38'},deductions:{},selectedDefects:['a'],selectedDeductions:[],standardOutputPerHour:380,...patch});
const validate=(lines)=>validateMachineLines({processCode:'DO',machineLines:lines,isProductValid:()=>true});
test('DO rejects mismatched NG without a machine and preserves user numbers',()=>{
  const row=line({defects:{a:'74'}});
  assert.match(validate([row]),/Máy 1.*74.*38/);
  assert.equal(row.ngQuantity,'38');
  assert.equal(row.defects.a,'74');
  assert.equal(validate([line()]),null);
});
test('DO validates every row even if opposite errors cancel in the parent total',()=>{
  // Isolate the per-row NG reconciliation invariant from DO's separately
  // enforced one-machine policy; two synthetic rows are needed to show that
  // opposite errors cannot cancel at the parent total.
  assert.match(validateMachineLines({processCode:'DO',machineLines:[line({ngQuantity:'38',defects:{a:'74'}}),line({ngQuantity:'36',defects:{a:'0'}})],isProductValid:()=>true,maxMachines:2}),/74.*38/);
});
test('DO explicit AUTO never maps to base; exact canonical spelling retained',()=>{
  const base={product_code:'6270-r7',standard_output:255};
  assert.equal(getFullProductCode('6270-R7-AUTO',[base],'DO'),'6270-R7-AUTO');
  assert.equal(getFullProductCode('6270-R7-AUTO',[base],'GC'),'6270-R7-AUTO');
  assert.equal(getFullProductCode('6270-R7-AUTO',[base,{...base}],'DO'),'6270-R7-AUTO');
  assert.equal(getFullProductCode('6270-R7-AUTO',[],'DO'),'6270-R7-AUTO');
  const exact={product_code:'6270-r7-AUTO',standard_output:500};
  assert.equal(getFullProductCode('6270-r7-AUTO',[base,exact],'DO'),exact.product_code);
});
test('DO product-only payloads keep per-row NG and canonical code without GC execution mode',()=>{
  const products=[{product_code:'6270',standard_output:380},{product_code:'6270-r7',standard_output:255}];
  const result=buildProductionReportPayloads({processId:3,processCode:'DO',clientRequestId:'test',form:{workDate:'2026-11-28',shift:'A',productName:'6270',ttNg:'74',ttOk:'1608',actualOutput:'1682'},extraData:{},operationType:'CUT',isCutLongProcess:false,usesAnyMachine:true,usesMultiMachineLines:true,usesSingleMachine:false,machineLines:[line({productCode:'6270-AUTO'}),line({productCode:'6270-r7-AUTO',ngQuantity:'36',defects:{a:'36'},standardOutputPerHour:255})],machineOptions:[],productOptions:products,activeNgOptions:[{key:'a',id:1,code:'DO_NG_01',label:'Lớn'}],deductions:{},activeDeductionOptions:[]});
  assert.equal(result.length,2);
  assert.equal(result[0].product_name,'6270-AUTO');
  assert.equal(result[1].product_name,'6270-R7-AUTO');
  assert.equal(result[0].tt_ng,38);
  assert.equal(result[1].tt_ng,36);
  for(const payload of result){
    assert.equal(payload.defects.reduce((sum,d)=>sum+d.quantity,0),payload.tt_ng);
    assert.equal(payload.extra_data.execution_method,'MANUAL');
  }
});

test('DO machine runs never reuse aggregate NG details from the shared form',()=>{
  const first=line({machineCode:'13',productCode:'8UM',hours:'1',minutes:'30',ngQuantity:'77',defects:{a:'49',b:'20',c:'8'},selectedDefects:['a','b','c'],standardOutputPerHour:950});
  const second=line({machineCode:'13',productCode:'8UM',ngQuantity:'338',defects:{a:'273',b:'45',c:'20'},selectedDefects:['a','b','c'],standardOutputPerHour:950});
  const args={processId:3,processCode:'DO',clientRequestId:'test-machine',form:{workDate:'2026-11-29',shift:'C',machineNo:'13',productName:'8UM',ttNg:'415',ttOk:'1608',actualOutput:'2023',actualTime:'1.5',totalTime:'1.5',a:'322',b:'65',c:'28'},extraData:{},operationType:'CUT',isCutLongProcess:false,usesAnyMachine:true,usesMultiMachineLines:true,usesSingleMachine:false,machineLines:[first,second],machineOptions:[],productOptions:[{product_code:'8UM',standard_output:950}],activeNgOptions:[{key:'a',id:90271,code:'DO_NG_01',label:'Lớn'},{key:'b',id:90270,code:'DO_NG_02',label:'Nhỏ'},{key:'c',id:90272,code:'DO_NG_03',label:'Fure cao su'}],deductions:{},activeDeductionOptions:[]};
  const payloads=buildProductionReportPayloads(args);
  assert.equal(payloads.length,2);
  for(const [index,p] of payloads.entries()){
    const expected=[77,338][index];
    assert.equal(p.machine_lines.length,1);
    assert.equal(p.machine_lines[0].ng_quantity,expected);
    assert.equal(p.defects.reduce((sum,d)=>sum+d.quantity,0),expected);
    assert.equal(p.machine_lines[0].defects.reduce((sum,d)=>sum+d.quantity,0),expected);
    assert.equal(p.client_request_id,'test-machine-D'+(index+1));
  }
  assert.equal(args.form.a,'322');
  assert.equal(first.ngQuantity,'77');
  const zero=buildProductionReportPayloads({...args,machineLines:[line({...first,ngQuantity:'0',defects:{},selectedDefects:[]})]})[0];
  assert.equal(zero.defects.length,0);
  assert.equal(zero.machine_lines[0].ng_quantity,0);
});
