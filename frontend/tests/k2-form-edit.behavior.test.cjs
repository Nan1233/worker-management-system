const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const root=path.join(__dirname,'../src/pages/worker');
function load(name){
 const code=ts.transpileModule(fs.readFileSync(path.join(root,name+'.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const m={exports:{}};
 new Function('exports','require','module',code)(m.exports,request=>{if(request.startsWith('./'))return load(request.slice(2));throw Error(request);},m);
 return m.exports;
}
const {readK2Shortage,projectK2SingleMachine,k2EditActualHours}=load('k2FormContract');
const {calculateNgTotal}=load('processQualityLogic');
const {validateMachineLines}=load('processPageValidation');
const options=[{key:'ce',label:'Tái đi CVN'},{key:'ch',label:'KQD'},{key:'cf',label:'THIẾU LIỆU'},{key:'cg',label:'CHỜ XLBV'},{key:'normal',label:'Normal'}];
const form={machineNo:'M1',productName:'P1',actualHours:'4',actualMinutes:'0',ttOk:'185',ce:'8',ch:'4',cf:'5',cg:'3',normal:'7',k2WorkbookMode:'K2',k2ShortageHours:'1'};
test('K2 edit hydration distinguishes numeric zero, explicit F and historical absence',()=>{
 for(const f of [0,1]){
  assert.equal(readK2Shortage('K2',JSON.stringify({k2_shortage_hours:f})),f);
  assert.equal(k2EditActualHours(f,4,3),4);
 }
 assert.equal(readK2Shortage('K2',{}),null);
 assert.equal(readK2Shortage('K1',{k2_shortage_hours:1}),null);
 assert.equal(readK2Shortage('K2',{k2_shortage_hours:'1'}),null);
 assert.equal(k2EditActualHours(null,4,3),3);
});
test('K2 form projection retains ID, metadata, 27 details and 15 counted NG',()=>{
 const original={id:42,machineEventId:17,standardOutputPerHour:100,standardTimeSeconds:36,standardSource:'MACHINE'};
 const line=projectK2SingleMachine(form,original,{e:'120'},['e'],options);
 assert.equal(line.id,42);assert.equal(line.machineEventId,17);assert.equal(line.standardTimeSeconds,36);
 assert.equal(Object.values(line.defects).reduce((s,v)=>s+Number(v),0),27);
 assert.equal(line.ngQuantity,'15');assert.equal(line.okQuantity,'185');
 assert.equal(calculateNgTotal(form,options),15);
 assert.equal(calculateNgTotal({...form,k2ShortageHours:'0'},options),15);
 assert.equal(calculateNgTotal({...form,k2WorkbookMode:'',k2ShortageHours:''},options),27);
 assert.equal(calculateNgTotal({...form,k2WorkbookMode:''},options),27);
 for(const f of ['0','1']) assert.equal(validateMachineLines({processCode:'K2',k2ShortageHours:f,activeNgOptions:options,machineLines:[line]}),null);
 assert.notEqual(validateMachineLines({processCode:'K2',k2ShortageHours:'9',activeNgOptions:options,machineLines:[line]}),null);
 assert.notEqual(validateMachineLines({processCode:'K2',k2ShortageHours:'1',activeNgOptions:options,machineLines:[{...line,ngQuantity:'27'}]}),null);
 for(const processCode of ['K1','K2']) assert.equal(validateMachineLines({processCode,activeNgOptions:options,machineLines:[{...line,ngQuantity:'27'}]}),null);
});

test('approved K2 quantity-only payload keeps all details but counts 15',()=>{const {approvedInspectionQuantity}=load('k2FormContract');const opts=options.map((o,i)=>({...o,id:i+1}));const line=projectK2SingleMachine(form,{id:42},{},[],opts);const p=approvedInspectionQuantity(line,opts,true);assert.deepEqual([p.id,p.ok_quantity,p.ng_quantity,p.actual_quantity],[42,185,15,200]);assert.equal(p.defects.reduce((sum,d)=>sum+d.quantity,0),27);assert.equal(approvedInspectionQuantity(line,opts,false).ng_quantity,27);assert.deepEqual(Object.keys(p).sort(),['actual_quantity','defects','id','ng_quantity','ok_quantity']);});

test('approved K2 display and submitted quantity share counted NG',()=>{const {approvedInspectionNg,approvedInspectionQuantity}=load('k2FormContract');const opts=options.map((o,i)=>({...o,id:i+1}));const line=projectK2SingleMachine(form,{id:42},{},[],opts);assert.equal(approvedInspectionNg(line,opts,true),15);assert.equal(approvedInspectionNg(line,opts,false),27);assert.equal(approvedInspectionNg(line,opts,true),approvedInspectionQuantity(line,opts,true).ng_quantity);});
