const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),Module=require('node:module');
const file=path.join(__dirname,'../src/pages/manager/dashboardPendingQuantity.ts');
const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
const {reportTotal}=m.exports;
test('pending saved quantity distinguishes unavailable, invalid and zero without reconstructing totals',()=>{
 for(const process_code of ['XLBV','SX3','EP','GC','MAI','DO','K1','K2','CAN']){
  for(const actual_output of [undefined,null,'',' ',false,-1,'bad',Infinity])assert.equal(reportTotal({process_code,actual_output,tt_ok:5,tt_ng:2}),null);
  assert.equal(reportTotal({process_code,actual_output:0,tt_ok:5,tt_ng:2}),0);
  assert.equal(reportTotal({process_code,actual_output:'93.000'}),93);
  assert.equal(reportTotal({process_code,actual_output:1.25}),process_code==='CAN'?1.25:null);
 }
 assert.equal(reportTotal({process_code:'CAN',actual_output:1.234}),null);
});
