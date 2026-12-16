'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readExcelChanges, _private } = require('../electron/excelDbSync.cjs');
const { EXCEL_SYNC_CONTRACT_VERSION } = require('../../shared/excelSyncContract.cjs');

async function fixture(t, ids, metaIds = [1], snapshot = { worker_code: '599' }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-id-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('ID TEST');
  const meta = wb.addWorksheet('_KTC_SYNC');
  const columns = ['stt','id','workerCode','shift','product',...(metaIds.length===0?['actualTime','ok']:[])].map((key,i)=>({key,index:i+1}));
  meta.getCell('A1').value = JSON.stringify({ version: EXCEL_SYNC_CONTRACT_VERSION, sheetName: sheet.name, processCode: 'MAI', columns });
  metaIds.forEach((id,i)=> {
    meta.getCell(i+3,1).value=id;
    meta.getCell(i+3,2).value='2026-12-01T00:00:00.000Z';
    meta.getCell(i+3,4).value=JSON.stringify(snapshot);
  });
  sheet.getCell('A6').value='01/12/2026';
  ids.forEach((id,i)=> {
    sheet.getRow(i+7).values=[i+1,id,'599','A','P1',...(metaIds.length===0?[2,100]:[])];
  });
  const file=path.join(dir,'fixture.xlsx');
  await wb.xlsx.writeFile(file);
  return file;
}
for (const [name,id] of Object.entries({zero:0,negative:-1,text:'abc',fraction:1.5,unsafe:Number.MAX_SAFE_INTEGER+1,boolean:true,formula:{formula:'1',result:1},whitespace:' ',exponent:'1e0'})) {
  test('reject invalid report ID: '+name, async t=>{
    const file=await fixture(t,[id]);
    await assert.rejects(readExcelChanges(file,{readOnly:true}),/ID báo cáo không hợp lệ/);
  });
}
test('reject duplicate report ID',async t=>{
  await assert.rejects(readExcelChanges(await fixture(t,[1,1]),{readOnly:true}),/cùng ID/);
});
test('reject unknown report ID',async t=>{
  await assert.rejects(readExcelChanges(await fixture(t,[2]),{readOnly:true}),/không có trong metadata/);
});
test('reject missing snapshot',async t=>{
  await assert.rejects(readExcelChanges(await fixture(t,[1],[1],{}),{readOnly:true}),/Thiếu snapshot/);
});
test('reject unsafe metadata ID',async t=>{
  await assert.rejects(readExcelChanges(await fixture(t,[1],[Number.MAX_SAFE_INTEGER+1]),{readOnly:true}),/ID báo cáo không hợp lệ/);
});
test('strict parser distinguishes empty and valid IDs',()=>{
  for(const value of [null,undefined,'']) assert.equal(_private.parseReportId(value,'test'),null);
  for(const value of [1,'1',Number.MAX_SAFE_INTEGER]) assert.equal(_private.parseReportId(value,'test'),Number(value));
});

test('cleared existing ID never becomes CREATE',async t=>{
  await assert.rejects(readExcelChanges(await fixture(t,[null]),{readOnly:true}),/không còn trong Excel/);
});
test('removed row never becomes DELETE',async t=>{
  const result=await readExcelChanges(await fixture(t,[]),{readOnly:true});
  assert.deepEqual(result.changes,[]);
});
test('missing original worker identity is rejected',async t=>{
  await assert.rejects(readExcelChanges(await fixture(t,[1],[1],{shift:'A'}),{readOnly:true}),/Thiếu mã NV/);
});
test('mismatched worker identity is rejected',async t=>{
  await assert.rejects(readExcelChanges(await fixture(t,[1],[1],{worker_code:'600'}),{readOnly:true}),/không khớp snapshot/);
});
test('new row without missing original IDs is allowed',async t=>{
  const result=await readExcelChanges(await fixture(t,[null],[]),{readOnly:true});
  assert.equal(result.changes.length,1);
  assert.equal(result.changes[0].create,true);
});
test('changed production date is compared with original date',async t=>{
  const result=await readExcelChanges(await fixture(t,[1],[1],{worker_code:'599',work_date:'2026-11-30'}),{readOnly:true});
  assert.equal(result.changes[0].patch.work_date,'2026-12-01');
});
function helperFixture(rows) {
  const wb=new ExcelJS.Workbook();
  const sheet=wb.addWorksheet('TAY MÁY CẮT LỒNG');
  rows.forEach((values,i)=>{sheet.getRow(i+4).values=values;});
  return wb;
}
test('duplicate GC helper IDs rejected',()=>{
  assert.throws(()=>_private.parseGcHelperSheet(helperFixture([[5,1],[6,1]])),/ID báo cáo trùng/);
});
test('duplicate GC helper source rows rejected',()=>{
  assert.throws(()=>_private.parseGcHelperSheet(helperFixture([[5,1],[5,2]])),/dòng nguồn trùng/);
});
test('fractional GC helper IDs rejected, not rounded',()=>{
  assert.throws(()=>_private.parseGcHelperSheet(helperFixture([[5,1.5]])),/ID báo cáo không hợp lệ/);
});
test('uncalculated helper formula is not interpreted as ID',()=>{
  const helper=_private.parseGcHelperSheet(helperFixture([[{formula:'A1'},{formula:'B1'}]]));
  assert.equal(helper.byId.size,0);
  assert.equal(helper.bySourceRow.size,0);
});
test('cached helper formula results identify rows',()=>{
  const helper=_private.parseGcHelperSheet(helperFixture([[{formula:'5',result:5},{formula:'1',result:1}]]));
  assert.equal(helper.byId.get(1).sourceRow,5);
});
test('cached zero ID from blank source is not an existing report',()=>{
  const helper=_private.parseGcHelperSheet(helperFixture([[5,{formula:'B1',result:0}]]));
  assert.equal(helper.byId.size,0);
  assert.equal(helper.bySourceRow.get(5).reportId,null);
});

test('unmapped fields retain the approved snapshot',()=>{
  const original={work_date:'2026-12-01',shift:'A',operation_type:'NEST',operation_mode:'MACHINE',machine_no:'5',product_name:'P1',training_percent:80,actual_time:7.5,tt_ok:123,note:'keep',deductions:[],defects:[]};
  assert.deepEqual(_private.normalizeEditable({},[],'MACHINE',original),original);
});
test('mapped fields still accept intentional edits',()=>{
  const original={training_percent:80,actual_time:7.5,tt_ok:123,note:'keep'};
  const patch=_private.normalizeEditable({training:0.9,actualTime:6,ok:0,note:''},[],'MACHINE',original);
  assert.equal(patch.training_percent,90);
  assert.equal(patch.actual_time,6);
  assert.equal(patch.tt_ok,0);
  assert.equal(patch.note,'');
});

test('unchanged exported display values never overwrite DB snapshot',async t=>{
  const result=await readExcelChanges(await fixture(t,[1],[1],{
    worker_code:'599',work_date:'2026-12-01',shift:'A',product_name:'DB-P1',
    exported_values:{product_name:'P1'}
  }),{readOnly:true});
  assert.deepEqual(result.changes,[]);
});
test('edited display value generates only its intended patch',async t=>{
  const result=await readExcelChanges(await fixture(t,[1],[1],{
    worker_code:'599',work_date:'2026-12-01',shift:'A',product_name:'DB-P1',
    exported_values:{product_name:'EXPORTED-P1'}
  }),{readOnly:true});
  assert.equal(result.changes.length,1);
  assert.deepEqual(result.changes[0].patch,{product_name:'P1'});
});

test('Excel sync rejects invalid whole-piece quantities without rounding',()=>{
  for(const code of ['GC','MAI','DO','K1','K2','EP','XLBV','SX3']){
    for(const value of [1.5,-1,true,'abc','12,5',Number.MAX_SAFE_INTEGER+1]){
      assert.throws(()=>_private.normalizeEditable({ok:value},[],'MANUAL',{},code),/số nguyên không âm/);
    }
    assert.equal(_private.normalizeEditable({ok:0},[],'MANUAL',{},code).tt_ok,0);
    assert.equal(_private.normalizeEditable({ok:'12'},[],'MANUAL',{},code).tt_ok,12);
  }
});
test('Excel sync preserves valid CAN decimal quantities',()=>{
  for(const value of [12.5,'12,5','12.50']){
    assert.equal(_private.normalizeEditable({ok:value},[],'MANUAL',{},'CAN').tt_ok,12.5);
  }
});
test('invalid deduction input cannot silently remove an existing detail',()=>{
  const columns=[{key:'deduction:1',typeId:1}];
  const original={deductions:[{deduction_type_id:1,hours:2}]};
  assert.throws(()=>_private.normalizeEditable({'deduction:1':'abc'},columns,'MANUAL',original,'MAI'),/số hữu hạn không âm/);
  assert.deepEqual(_private.normalizeEditable({'deduction:1':''},columns,'MANUAL',original,'MAI').deductions,[]);
});
