const test = require('node:test');
const assert = require('node:assert/strict');
const {createStandardResolver}=require('../services/standardResolutionService');
const base={product_standard_id:1,product_code:'6270-r7',work_type:'Đo',standard_output:'255'};
function resolver(rows, versions=[]){
  return createStandardResolver({query:async(sql,params=[])=>{
    if(sql.includes('FROM product_standards')) {
      const code=String(params[1]||'').trim();
      if(sql.includes('TRIM(encoding_code)')) return [];
      const insensitive=sql.includes('UPPER(TRIM(product_code))');
      return rows.filter(r=>insensitive?r.product_code.toUpperCase()===code.toUpperCase():r.product_code===code);
    }
    if(sql.includes('FROM product_standard_versions')) return versions;
    throw new Error('Unexpected SQL: '+sql);
  }});
}
const input={processId:3,productCode:'6270-r7-AUTO',workDate:'2026-11-28',operationMode:'MANUAL'};
test('DO dated resolver falls back from legacy AUTO to existing base product',async()=>{
  const r=await resolver([base]).resolveStandard(input);
  assert.equal(r.productCode,base.product_code);
  assert.equal(r.standardOutput,255);
});
test('DO exact AUTO standard retains priority',async()=>{
  const exact={...base,product_standard_id:2,product_code:input.productCode,standard_output:'500'};
  const r=await resolver([base,exact]).resolveStandard(input);
  assert.equal(r.productCode,input.productCode);
  assert.equal(r.standardOutput,500);
});
test('DO legacy AUTO cannot use absent or ambiguous base',async()=>{
  await assert.rejects(resolver([]).resolveStandard(input),e=>e.code==='HISTORICAL_STANDARD_NOT_FOUND');
  await assert.rejects(resolver([base,{...base,product_standard_id:2}]).resolveStandard(input),e=>e.code==='STANDARD_EFFECTIVE_RANGE_CONFLICT');
});
test('DO explicit historical version does not silently switch product identity',async()=>{
  await assert.rejects(resolver([base]).resolveStandard({...input,standardVersionId:19}),e=>e.code==='HISTORICAL_STANDARD_NOT_FOUND');
});
