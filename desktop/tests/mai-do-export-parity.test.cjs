const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const JSZip = require('jszip');
const ExcelJS = require('exceljs');
const { buildProcessExcelLocal, _private } = require('../electron/companyExcelLocal.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const templateRoot = path.join(repoRoot, 'backend', 'templates');

async function normalizeAbsoluteRelationshipTargets(inputBuffer) {
  const zip = await JSZip.loadAsync(inputBuffer);
  for (const relationshipPath of Object.keys(zip.files).filter((name) => name.endsWith('.rels'))) {
    const match = /^(.*)\/_rels\/([^/]+)\.rels$/.exec(relationshipPath);
    const sourcePart = relationshipPath === '_rels/.rels' ? '' : (match ? `${match[1]}/${match[2]}` : '');
    const sourceDirectory = path.posix.dirname(sourcePart);
    const xml = await zip.file(relationshipPath).async('string');
    const normalized = xml.replace(/Target="([^"]+)"/g, (whole, target) => {
      if (!target.startsWith('/')) return whole;
      const absoluteTarget = target.replace(/^\/+/, '').split(/[?#]/, 1)[0];
      const relativeTarget = sourceDirectory === '.' ? absoluteTarget : path.posix.relative(sourceDirectory, absoluteTarget);
      return `Target="${relativeTarget}${target.slice(absoluteTarget.length + 1)}"`;
    });
    if (normalized !== xml) zip.file(relationshipPath, normalized);
  }
  // ExcelJS 4.4.0 crashes in reconcile() when a drawing .rels part exists
  // without its matching drawing XML. Such orphan relationships carry no
  // renderable drawing; remove only those orphan .rels entries in-memory.
  for (const relationshipPath of Object.keys(zip.files)) {
    const drawingRelsPrefix = 'xl/drawings/_rels/';
    const drawingRelsSuffix = '.xml.rels';
    if (relationshipPath.startsWith(drawingRelsPrefix) && relationshipPath.endsWith(drawingRelsSuffix)) {
      const drawingName = relationshipPath.slice(drawingRelsPrefix.length, -drawingRelsSuffix.length);
      if (!zip.file(`xl/drawings/${drawingName}.xml`)) zip.remove(relationshipPath);
    }
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

async function readRawWorkbook(fileOrBuffer) {
  const input = typeof fileOrBuffer === 'string' ? fs.readFileSync(fileOrBuffer) : fileOrBuffer;
  const zip = await JSZip.loadAsync(input);
  const workbookXml = await zip.file('xl/workbook.xml').async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const relTargets = {};
  for (const match of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    if (attrs.Id && attrs.Target) relTargets[attrs.Id] = attrs.Target.replace(/^\//, '').replace(/^xl\//, '');
  }
  const sheets = [];
  for (const match of workbookXml.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const target = relTargets[attrs['r:id']];
    if (!target) continue;
    const sheetPath = target.startsWith('worksheets/') ? `xl/${target}` : `xl/worksheets/${target}`;
    const xml = await zip.file(sheetPath).async('string');
    sheets.push({ name: attrs.name, state: attrs.state || 'visible', xml });
  }
  const stylesXml = await zip.file('xl/styles.xml').async('string');
  return { sheets, stylesXml };
}

function rawFormulaCount(xml) {
  return (xml.match(/<f(?:\s|>)/g) || []).length;
}

function columnName(number) {
  let name = '';
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
}

async function readExcelJsWorkbook(fileOrBuffer) {
  const input = typeof fileOrBuffer === 'string' ? fs.readFileSync(fileOrBuffer) : fileOrBuffer;
  const workbook = new ExcelJS.Workbook();
  // The original files require compatibility repair. Exported ExcelJS files
  // should already use standard parts; only repair if the reader rejects them.
  if (typeof fileOrBuffer !== 'string') {
    try { await workbook.xlsx.load(input); return workbook; }
    catch (_) {
      const repaired = new ExcelJS.Workbook();
      await repaired.xlsx.load(await _private.normalizeAbsoluteRelationshipTargets(input));
      return repaired;
    }
  }
  await workbook.xlsx.load(await _private.normalizeAbsoluteRelationshipTargets(input));
  return workbook;
}

function styleSnapshot(sheet, maxRow = 12, maxColumn = 49) {
  const result = {};
  for (let row = 1; row <= maxRow; row += 1) {
    for (let column = 1; column <= maxColumn; column += 1) {
      const address = `${columnName(column)}${row}`;
      result[address] = JSON.parse(JSON.stringify(sheet.getCell(address).style || {}));
    }
  }
  return result;
}
async function measured(label, action) {
  const start=performance.now();
  try { return await action(); } finally { console.log('[parity-profile] '+label+' '+(performance.now()-start).toFixed(1)+'ms'); }
}
const cases = [
  { code: 'MAI', file: 'TT_MAI_TEMPLATE.xlsx', sheet: 'TT Mài' },
  { code: 'DO', file: 'TT_DO_TEMPLATE.xlsx', sheet: 'TT Đo' }
];

for (const item of cases) {
  test(`${item.code}: xuất từ đúng template gốc và giữ nguyên công thức/style/sheet`, async (t) => {
    const sourcePath = path.join(templateRoot, item.file);
    assert.ok(fs.existsSync(sourcePath), `Thiếu template test: ${sourcePath}`);

    t.diagnostic(item.code + ': reading original OOXML');
    const originalRaw = await readRawWorkbook(sourcePath);
    const originalRawSheet = originalRaw.sheets.find((sheet) => sheet.name === item.sheet);
    assert.ok(originalRawSheet, `Template gốc thiếu sheet ${item.sheet}`);
    const originalSheetStates = originalRaw.sheets.map((sheet) => [sheet.name, sheet.state]);

    t.diagnostic(item.code + ': building workbook');
    const built = await measured('build '+item.code,()=>buildProcessExcelLocal({
      appPath: path.join(repoRoot, 'desktop'),
      date: '2026-10-01',
      processCode: item.code,
      payload: { groups: { MAI_DO: { processes: [] } } }
    }));

    assert.equal(path.resolve(built.sourcePath), path.resolve(sourcePath),
      'Không được lấy template cùng tên từ thư mục khác hoặc bản cũ');
    assert.equal(built.fileName, item.code === 'MAI' ? '05_MAI_10-2026.xlsx' : '06_DO_10-2026.xlsx');

    // Inspect OOXML for workbook structure/formulas, and use ExcelJS's effective
    // style model for formatting parity after the same relationship normalization.
    t.diagnostic(item.code + ': checking output OOXML');
    const outputRaw = await readRawWorkbook(built.buffer);
    const outputRawSheet = outputRaw.sheets.find((sheet) => sheet.name === item.sheet);
    assert.ok(outputRawSheet, `Workbook xuất thiếu sheet ${item.sheet}`);
    assert.deepEqual(outputRaw.sheets.filter((sheet) => sheet.name !== '_KTC_META')
      .map((sheet) => [sheet.name, sheet.state]), originalSheetStates,
      'Không được ẩn/hiện hoặc đổi trạng thái các sheet gốc');
    assert.equal(rawFormulaCount(outputRawSheet.xml), rawFormulaCount(originalRawSheet.xml),
      'Không được xóa công thức trong sheet template');
    // Compare ExcelJS's effective style objects after applying the same compatibility
    // normalization to both workbooks. Raw OOXML IDs/attribute order are serializer
    // details and can change during a valid ExcelJS round-trip.
    t.diagnostic(item.code + ': loading original ExcelJS workbook');
    const originalWorkbook = await measured('read original '+item.code,()=>readExcelJsWorkbook(sourcePath));
    t.diagnostic(item.code + ': loading exported ExcelJS workbook');
    const outputWorkbook = await measured('read exported workbook',()=>readExcelJsWorkbook(built.buffer));
    const originalStyleSheet = originalWorkbook.getWorksheet(item.sheet);
    const outputStyleSheet = outputWorkbook.getWorksheet(item.sheet);
    assert.ok(originalStyleSheet, `ExcelJS không đọc được sheet gốc ${item.sheet}`);
    assert.ok(outputStyleSheet, `ExcelJS không đọc được sheet xuất ${item.sheet}`);
    t.diagnostic(item.code + ': comparing effective cell styles');
    const originalStyles = styleSnapshot(originalStyleSheet);
    const outputStyles = styleSnapshot(outputStyleSheet);
    for (const [address, style] of Object.entries(originalStyles)) {
      assert.deepEqual(outputStyles[address], style,
        `Định dạng hiệu lực ô ${address} bị thay đổi so với template`);
    }
  });
}

test('Mài và Đo phải dùng hai template khác nhau', () => {
  const mai = fs.readFileSync(path.join(templateRoot, 'TT_MAI_TEMPLATE.xlsx'));
  const doTemplate = fs.readFileSync(path.join(templateRoot, 'TT_DO_TEMPLATE.xlsx'));
  assert.notDeepEqual(mai, doTemplate, 'Template Mài và Đo không được dùng chung một workbook');
});

// Real template round-trip with approved-edit synthetic values (not live data).
for (const item of cases) {
  test(item.code + ': edited approved workbook cells and cleared details', async () => {
    const layout = _private.LAYOUTS[item.code];
    const fixed = layout.fixed;
    // Synthetic ordered catalogue: verify ID mapping, not company header authority.
    const deductionTypes = [{id:101,code:'SYNTH-A'},{id:102,code:'SYNTH-B'}];
    const defectTypes = [{id:201,code:'SYNTH-X'},{id:202,code:'SYNTH-Y'}];
    const report = {id:991,process_code:item.code,operation_mode:'MANUAL',work_date:'2026-12-01',worker_code:'991',full_name:'Synthetic parity',product_name:'SYNTH',shift:'A',training_percent_snapshot:50,training_percent:50,standard_output:100,actual_time:3,total_time:3.25,deduction_time:0.25,tt_ok:70,tt_ng:5,actual_output:75,deductions:[{deduction_type_id:102,hours:0.15},{deduction_type_id:101,hours:0.10}],defects:[{defect_type_id:202,quantity:3},{defect_type_id:201,quantity:2}]};
    const build = async (r) => {
      const result = await measured('build '+item.code,()=>buildProcessExcelLocal({appPath:path.join(repoRoot,'desktop'),date:'2026-12-01',processCode:item.code,payload:{groups:{MAI_DO:{processes:[{process:{process_code:item.code},reports:[r],deductionTypes,defectTypes}]}}}}));
      assert.equal(result.reportCount,1);
      const book = await measured('read exported '+item.code,()=>readExcelJsWorkbook(result.buffer));
      const sheet = book.getWorksheet(item.sheet);
      let target;
      sheet.eachRow(row=>{if(String(row.getCell(fixed.workerCode).value)==='991')target=row;});
      assert.ok(target,'synthetic approved row missing');
      const raw=(await readRawWorkbook(result.buffer)).sheets.find(s=>s.name===item.sheet);
      for(const col of [fixed.deductionTotal,fixed.totalNg]){
        const cell=target.getCell(col);
        if(cell.type!==ExcelJS.ValueType.Formula)continue;
        const address=cell.address;
        const entry=new RegExp('<c\\b(?=[^>]*\\br="'+address+'")([^>]*?)(?<!/)>([\\s\\S]*?)</c>').exec(raw.xml);
        assert.ok(entry,'missing raw formula cell '+address);
        const values=[...entry[2].matchAll(/<v>([^<]*)<\/v>/g)];
        assert.equal(values.length,1,'exactly one cached result '+address);
        assert.equal(Number(values[0][1]),col===fixed.deductionTotal?r.deduction_time:r.tt_ng);
        assert.ok(values[0][1].length,'cached value must not be empty');
      }
      return target;
    };
    // ExcelJS 4.4.0 FormulaValue.value omits falsy results; Cell.result reads
    // the underlying model. A missing cache remains undefined and fails below.
    const value = (row,col) => {const cell=row.getCell(col);return cell.type===ExcelJS.ValueType.Formula?cell.result:cell.value;};
    for (const r of [report,{...report,total_time:3,deduction_time:0,tt_ng:0,actual_output:70,deductions:[],defects:[]}]) {
      const row=await build(r);
      for(const [col,expected] of [[fixed.training,0.5],[fixed.totalTime,r.total_time],[fixed.actualTime,3],[fixed.deductionTotal,r.deduction_time],[fixed.standardOutput,150],[fixed.actualOutput,r.actual_output],[fixed.ok,70],[fixed.totalNg,r.tt_ng],[fixed.achievement,r.actual_output/150]]) {
        assert.ok(Math.abs(Number(value(row,col))-expected)<1e-8, item.code+' column '+col+' expected '+expected+' got '+value(row,col));
      }
      assert.equal(Number(value(row,layout.deductions[0])||0),r.deduction_time?0.10:0);
      assert.equal(Number(value(row,layout.deductions[0]+1)||0),r.deduction_time?0.15:0);
      assert.equal(Number(value(row,layout.defects[0])||0),r.tt_ng?2:0);
      assert.equal(Number(value(row,layout.defects[0]+1)||0),r.tt_ng?3:0);
      if(!r.tt_ng) for(let col=layout.defects[0];col<=layout.defects[1];col++) assert.equal(Number(value(row,col)||0),0);
      if(!r.deduction_time) for(let col=layout.deductions[0];col<=layout.deductions[1];col++) assert.equal(Number(value(row,col)||0),0);
    }
  });
}

// MACHINE correction fixture mirrors the HTTP acceptance: 2 net hours,
// 0.25h deduction, historical rate 100, training 50%, OK 91 / NG 9.
for(const item of cases){
 test(item.code+' MACHINE quantity correction and restore: actual XLSX round-trip',async()=>{
  const layout=_private.LAYOUTS[item.code], fixed=layout.fixed;
  const defectTypes=[{id:201,code:'SYNTH-X'}],deductionTypes=[{id:101,code:'SYNTH-A'}];
  const base={id:991,process_code:item.code,operation_mode:'MACHINE',work_date:'2026-12-01',worker_code:'991',full_name:'Synthetic machine parity',machine_no:'RC-MD-A',product_name:'RC-MD-X',shift:'A',training_percent_snapshot:50,training_percent:50,standard_output:100,standard_version_id:1,actual_time:2,total_time:2.25,deduction_time:.25,actual_output:100,deductions:[{deduction_type_id:101,hours:.25}]};
  const read=(row,col)=>{const cell=row.getCell(col);return Number(cell.type===ExcelJS.ValueType.Formula?cell.result:cell.value);};
  for(const [ok,ng] of [[90,10],[91,9],[93,7],[91,9]]){
   const defects=[{defect_type_id:201,quantity:ng}];
   const line={id:501,machine_code:'RC-MD-A',product_code:'RC-MD-X',standard_output:100,standard_version_id:1,machine_time_hours:2.25,deduction_time_hours:.25,maximum_output:225,ok_quantity:ok,ng_quantity:ng,counted_output:100,defects,deductions_json:base.deductions};
   const report={...base,tt_ok:ok,tt_ng:ng,defects,machineLines:[line],machine_lines:[line]};
   const result=await measured('build '+item.code,()=>buildProcessExcelLocal({appPath:path.join(repoRoot,'desktop'),date:base.work_date,processCode:item.code,payload:{groups:{MAI_DO:{processes:[{process:{process_code:item.code},reports:[report],deductionTypes,defectTypes}]}}}}));
   assert.equal(result.reportCount,1);
   const book=await measured('read exported '+item.code,()=>readExcelJsWorkbook(result.buffer)), sheet=book.getWorksheet(item.sheet);
   let row;sheet.eachRow(r=>{if(String(r.getCell(fixed.workerCode).value)==='991')row=r;});
   assert.ok(row);
   for(const [col,expected] of [[fixed.training,.5],[fixed.totalTime,2.25],[fixed.actualTime,2],[fixed.deductionTotal,.25],[fixed.standardOutput,100],[fixed.actualOutput,100],[fixed.ok,ok],[fixed.totalNg,ng],[fixed.achievement,1],[layout.defects[0],ng]]) assert.ok(Math.abs(read(row,col)-expected)<1e-8,item.code+' cell '+col+' expected '+expected+' got '+read(row,col));
  }
 });
}


test('MAI MACHINE four distinct runs across two machines retain net-hour historical targets in Desktop and real XLSX',async()=>{
 const {calculateProductionMetrics}=require('../electron/productionCalculationEngine.cjs');
 const runs=[['RC-MD-MAI-A','RC-MD-MAI-X',2,.25,100,90,10],['RC-MD-MAI-A','RC-MD-MAI-Y',1,.25,120,50,5],['RC-MD-MAI-A','RC-MD-MAI-X',1,.25,100,40,5],['RC-MD-MAI-B','RC-MD-MAI-Y',2,.5,120,100,10]];
 const reports=runs.map(([machine,product,net,cut,rate,ok,ng],i)=>({id:2001+i,process_code:'MAI',operation_mode:'MACHINE',status:'approved',work_date:'2026-12-01',worker_code:'992',full_name:'Synthetic multi-run',machine_no:machine,product_name:product,shift:'A',training_percent_snapshot:50,training_percent:100,standard_output:rate,total_time:net+cut,actual_time:net,deduction_time:cut,tt_ok:ok,tt_ng:ng,actual_output:ok+ng,deductions:[{deduction_type_id:101,hours:cut}],defects:[{defect_type_id:201,quantity:ng}],machineLines:[{machine_code:machine,product_code:product,machine_time_hours:net+cut,deduction_time_hours:cut,standard_output:rate,maximum_output:(net+cut)*rate,ok_quantity:ok,ng_quantity:ng,counted_output:ok+ng}]}));
 const metrics=reports.map(r=>calculateProductionMetrics(r));
 assert.deepEqual(metrics.map(m=>m.plannedOutput),[100,60,50,120]);
 assert.deepEqual(metrics.map(m=>m.adjustedOutput),[100,55,45,110]);
 const built=await measured('build MAI multi-run',()=>buildProcessExcelLocal({appPath:path.join(repoRoot,'desktop'),date:'2026-12-01',processCode:'MAI',payload:{groups:{MAI_DO:{processes:[{process:{process_code:'MAI'},reports,deductionTypes:[{id:101,code:'SYNTH-A'}],defectTypes:[{id:201,code:'SYNTH-X'}]}]}}}}));
 assert.equal(built.reportCount,4);
 const book=await measured('read exported workbook',()=>readExcelJsWorkbook(built.buffer)),sheet=book.getWorksheet('TT Mài'),fixed=_private.LAYOUTS.MAI.fixed;
 const rows=[];sheet.eachRow(r=>{if(String(r.getCell(fixed.workerCode).value)==='992')rows.push(r);});
 assert.equal(rows.length,4);
 const val=(r,col)=>Number(r.getCell(col).type===ExcelJS.ValueType.Formula?r.getCell(col).result:r.getCell(col).value);
 const actual=rows.map(r=>[val(r,fixed.totalTime),val(r,fixed.actualTime),val(r,fixed.deductionTotal),val(r,fixed.standardOutput),val(r,fixed.actualOutput),val(r,fixed.ok),val(r,fixed.totalNg),val(r,fixed.training)]);
 const expected=runs.map(([, ,net,cut,rate,ok,ng])=>[net+cut,net,cut,net*rate*.5,ok+ng,ok,ng,.5]);
 assert.deepEqual(actual.sort(),expected.sort());
 for(const r of rows)assert.ok(Math.abs(val(r,fixed.achievement)-val(r,fixed.actualOutput)/val(r,fixed.standardOutput))<1e-8);
});
