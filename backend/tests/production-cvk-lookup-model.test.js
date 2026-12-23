'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { findExistingCvkReport } = require('../models/productionCvkLookupModel');

const selection = {
  workerId: 49,
  workDate: '2026-11-11',
  shift: 'A',
  workType: 'Kiểm tra'
};

test('CVK lookup returns pending report without querying approved reports', async () => {
  const queries = [];
  const pending = { id: 7, report_type: 'temp' };
  const result = await findExistingCvkReport(selection, async (sql, params) => {
    queries.push({ sql, params });
    return [[pending]];
  });

  assert.strictEqual(result, pending);
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /production_reports_temp/);
  assert.deepEqual(queries[0].params, [49, '2026-11-11', 'A', 'Kiểm tra']);
});

test('CVK lookup falls back to approved report when no active temporary report exists', async () => {
  const queries = [];
  const approved = { id: 8, report_type: 'approved' };
  const result = await findExistingCvkReport(selection, async (sql) => {
    queries.push(sql);
    return queries.length === 1 ? [[]] : [[approved]];
  });

  assert.strictEqual(result, approved);
  assert.match(queries[0], /production_reports_temp/);
  assert.match(queries[1], /FROM production_reports\s/);
});

test('CVK lookup rejects incomplete selection before any database query', async () => {
  let calls = 0;
  const query = async () => { calls += 1; return [[]]; };
  assert.equal(await findExistingCvkReport({ ...selection, workerId: 0 }, query), null);
  assert.equal(await findExistingCvkReport({ ...selection, workDate: 'bad-date' }, query), null);
  assert.equal(await findExistingCvkReport({ ...selection, workType: '' }, query), null);
  assert.equal(calls, 0);
});

test('CVK Xuất and Nhập lookup searches all historical work-type aliases in both tables',async()=>{
 const calls=[];
 const result=await findExistingCvkReport({...selection,workType:'Nhập'},async(sql,params)=>{
  calls.push({sql,params});return [[]];
 });
 assert.equal(result,null);
 assert.equal(calls.length,2);
 for(const {sql,params} of calls){
  assert.match(sql,/UPPER\(TRIM\(COALESCE/);
  assert.match(sql,/ IN \(/);
  assert.deepEqual(params.slice(0,3),[49,'2026-11-11','A']);
  assert.deepEqual(params.slice(3),['XUẤT NHẬP','XUẤT','NHẬP','XUẤT/NHẬP','XUAT NHAP','XUAT','NHAP','XUAT/NHAP']);
 }
});

test('CVK lookup rejects whitespace-only selection and trims work type and shift',async()=>{
 let calls=0;
 const query=async(_sql,params)=>{calls++;return [[]];};
 assert.equal(await findExistingCvkReport({...selection,workType:'   '},query),null);
 assert.equal(await findExistingCvkReport({...selection,shift:'   '},query),null);
 assert.equal(calls,0);
 const seen=[];
 await findExistingCvkReport({...selection,shift:' A ',workType:' Kiểm tra '},async(sql,params)=>{
  seen.push(params);return [[]];
 });
 assert.equal(seen.length,2);
 assert.deepEqual(seen[0],[49,'2026-11-11','A','Kiểm tra']);
});
