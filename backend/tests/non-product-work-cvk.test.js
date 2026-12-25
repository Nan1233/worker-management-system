const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCanonicalLogicalDuplicateIdentity, buildLogicalDuplicateKey } = require('../services/logicalDuplicateReportService');
const { normalizeNonProductWorkType } = require('../services/logicalDuplicateReportService');

test('CVK treats Xuất and Nhập as one Xuất nhập work type', () => {
  assert.equal(normalizeNonProductWorkType('Xuất'), 'XUẤT NHẬP');
  assert.equal(normalizeNonProductWorkType('Nhập'), 'XUẤT NHẬP');
  assert.equal(normalizeNonProductWorkType('Xuất nhập'), 'XUẤT NHẬP');
});

test('CVK duplicate identity includes work type', () => {
  const base = { workerId: 10, processId: 60006, processCode: 'CVK', workDate: '2026-09-09', shift: 'A', operationMode: 'MANUAL', machineNo: null, productName: null };
  const xuatNhap = buildCanonicalLogicalDuplicateIdentity({ ...base, workType: 'Xuất nhập' });
  const hoTro = buildCanonicalLogicalDuplicateIdentity({ ...base, workType: 'Hỗ trợ' });
  assert.notEqual(xuatNhap, hoTro);
  assert.notEqual(buildLogicalDuplicateKey({ ...base, workType: 'Xuất nhập' }), buildLogicalDuplicateKey({ ...base, workType: 'Hỗ trợ' }));
});

test('CVK canonical duplicate identity survives historical process ID repair', () => {
 const base={workerId:10,processCode:'CVK',workDate:'2026-12-20',shift:'A',
  operationMode:'MANUAL',workType:'Xuất',machineNo:null,productName:null};
 const old=buildLogicalDuplicateKey({...base,processId:60006});
 const current=buildLogicalDuplicateKey({...base,processId:30002,workType:'Nhập'});
 assert.equal(old,current);
 const other=buildLogicalDuplicateKey({...base,processId:30002,workType:'Hỗ trợ'});
 assert.notEqual(old,other);
 const independent=buildLogicalDuplicateKey({...base,processId:9,processCode:'SX3'});
 assert.notEqual(old,independent);
});
