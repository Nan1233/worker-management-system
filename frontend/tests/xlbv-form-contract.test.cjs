const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),Module=require('node:module');
const file=path.join(__dirname,'../src/pages/worker/xlbvFormContract.ts');
const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
const {validateXlbv,xlbvPayload,hydrateXlbv}=m.exports;
test('explicit classification and L, server-owned values omitted, legacy not inferred',()=>{
 assert.ok(validateXlbv({},5));assert.equal(validateXlbv({},5,true),'');assert.deepEqual(xlbvPayload({}),{});
 const form={xlbvClassification:'DIRECT',xlbvEligibleHours:'4',xlbvDescription:''};
 assert.equal(validateXlbv(form,5),'');assert.ok(validateXlbv(form,3));assert.ok(validateXlbv({...form,xlbvEligibleHours:''},5));
 const payload=xlbvPayload(form);assert.deepEqual(payload,{xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',eligibleHours:4,description:null}});
 assert.deepEqual(hydrateXlbv(JSON.parse(JSON.stringify(payload))),form);
 for(const c of ['INDIRECT','OUTSIDE']){assert.ok(validateXlbv({...form,xlbvClassification:c},5));assert.equal(validateXlbv({xlbvClassification:c,xlbvEligibleHours:'0',xlbvDescription:'work'},5),'');}
});

test('legacy hydration uses defined string defaults and invalid classification is not serialized',()=>{assert.deepEqual(hydrateXlbv(null),{xlbvClassification:'',xlbvEligibleHours:'',xlbvDescription:''});assert.deepEqual(xlbvPayload({xlbvClassification:'UNKNOWN'}),{});});
