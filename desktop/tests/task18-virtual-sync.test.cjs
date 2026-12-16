'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createAcceptance}=require('../electron/task18Acceptance.cjs');
const {buildProcessWorkbookLocal}=require('../electron/monthlyWorkbookLocal.cjs');
const {readExcelChanges}=require('../electron/excelDbSync.cjs');
const ExcelJS=require('exceljs');
process.env.KTC_TASK18_RUNTIME_TEST='1';
test('real MAI workbook export/parser, API note-only mutation, stale replay, zero output and SQLite preservation',async()=>{
 const a=createAcceptance();
 try{
  const {apiUrl}=await a.listen(),headers={authorization:'Bearer '+a.testToken(),'content-type':'application/json'};
  const exportFile=async(name)=>{
   const res=await a.request(apiUrl+'/reports/export-excel/company-data?date=2026-12-14&process_codes=MAI',{headers});
   assert.equal(res.status,200);
   const payload=(await res.json()).data;
   const built=await buildProcessWorkbookLocal({date:'2026-12-14',payload,processCode:'MAI'});
   const file=path.join(a.dirs.exports,name);a.assertPath(file);fs.writeFileSync(file,built.buffer);return file;
  };
  const initial=await exportFile('initial.xlsx');
  assert.deepEqual((await readExcelChanges(initial,{readOnly:true})).changes,[]);
  const book=new ExcelJS.Workbook();await book.xlsx.readFile(initial);
  const meta=book.getWorksheet('_KTC_SYNC'),cfg=JSON.parse(meta.getCell('A1').value);
  const sheet=book.getWorksheet(cfg.sheetName),col=k=>cfg.columns.find(c=>c.key===k).index;
  const rows=[];sheet.eachRow(row=>{if(row.getCell(col('id')).value===18001)rows.push(row.number);});assert.equal(rows.length,1);
  // MAI has no editable note column in the approved template. Exercise note-only at the synthetic API boundary, not a fabricated workbook column.
  assert.equal(cfg.columns.some(c=>c.key==='note'),false);
  const original=JSON.parse(meta.getCell('D3').value);
  assert.equal(original.note,'synthetic only');
  await book.xlsx.writeFile(initial);
  const changes=(await readExcelChanges(initial,{readOnly:true})).changes;
  assert.deepEqual(changes,[]);
  const noteOnly=[{id:18001,expected_updated_at:meta.getCell('B3').value,patch:{note:'virtual note only'}}];
  const apply=changes=>a.request(apiUrl+'/production/excel-sync',{method:'POST',headers,body:JSON.stringify({changes})});
  assert.equal(noteOnly[0].expected_updated_at,'2026-12-14T02:00:00.000Z');
  const applied=await apply(noteOnly);assert.equal(applied.status,200);
  assert.equal((await applied.json()).results[0].updated_at,'2026-12-14T02:00:01.000Z');
  assert.equal((await apply(changes)).status,400);
  const stale=await apply(noteOnly);assert.equal(stale.status,207);assert.equal((await stale.json()).results[0].code,'STALE_VERSION');
  const next=await exportFile('next.xlsx');assert.deepEqual((await readExcelChanges(next,{readOnly:true})).changes,[]);
  const b2=new ExcelJS.Workbook();await b2.xlsx.readFile(next);
  const cfg2=JSON.parse(b2.getWorksheet('_KTC_SYNC').getCell('A1').value);
  const s2=b2.getWorksheet(cfg2.sheetName),id2=cfg2.columns.find(c=>c.key==='id').index,ok2=cfg2.columns.find(c=>c.key==='ok').index;
  let row2;s2.eachRow(row=>{if(row.getCell(id2).value===18001)row2=row.number;});assert.ok(row2);
  s2.getCell(row2,ok2).value=0;await b2.xlsx.writeFile(next);
  const zero=(await readExcelChanges(next,{readOnly:true})).changes;
  assert.equal(zero.length,1);assert.equal(zero[0].id,18001);assert.equal(zero[0].expected_updated_at,'2026-12-14T02:00:01.000Z');assert.deepEqual(zero[0].patch,{tt_ok:0});assert.equal((await apply(zero)).status,200);
  const db=new DatabaseSync(a.database,{readOnly:true});try{
   const row=db.prepare('SELECT * FROM synthetic_reports').get();
   assert.equal(row.id,18001);assert.equal(row.updated_at,'2026-12-14T02:00:02.000Z');assert.equal(row.output,0);assert.equal(row.note,'virtual note only');assert.equal(row.revision,2);
   assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_reports').get().n,1);
   assert.equal(db.prepare('SELECT COUNT(*) AS n FROM synthetic_mutations').get().n,2);
   assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  }finally{db.close();}
  console.log('TASK18_SOURCE_COMPONENT_PASS real renderer/parser + synthetic API + SQLite; not Electron IPC');
 }finally{await a.close();fs.rmSync(a.root,{recursive:true,force:true});}
});
