'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ExcelJS = require('exceljs');
const { buildProcessWorkbookLocal } = require('../electron/monthlyWorkbookLocal.cjs');
const { WORKBOOK1_FORMS } = require('../electron/originalProcessExcelTemplate.cjs');

const source = path.resolve(__dirname,'../../backend/templates/Workbook1.xlsx');
const cases = Object.entries(WORKBOOK1_FORMS);
// This is a test oracle, not a generated export. Keep the parsed source private;
// consumers get detached values rather than shared mutable ExcelJS objects.
// All buildProcessWorkbookLocal calls and exported XLSX reloads stay independent.
function createReferenceReader(filename, read = async file => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(file);
  return workbook;
}) {
  let reference;
  return async () => {
    reference ??= Promise.resolve().then(() => read(filename));
    const book = await reference;
    const cell = value => ({ value: structuredClone(value.value), fill: structuredClone(value.fill) });
    return {
      getWorksheet(name) {
        const sheet = book.getWorksheet(name);
        if (!sheet) return undefined;
        return {
          getCell: (...args) => cell(sheet.getCell(...args)),
          getRow: row => ({ getCell: col => cell(sheet.getRow(row).getCell(col)) }),
          getColumn: col => ({ width: sheet.getColumn(col).width }),
        };
      },
    };
  };
}
const readOriginal = createReferenceReader(source);
test('reference workbook reader parses once and isolates values between assertions', async () => {
  let parses = 0;
  const fixture = new ExcelJS.Workbook();
  const sheet = fixture.addWorksheet('test');
  sheet.getCell('A1').value = { formula: '1+1', result: 2 };
  sheet.getCell('A1').fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FFFF0000'} };
  sheet.getColumn(1).width = 19;
  const read = createReferenceReader('fixture', async () => { parses++; return fixture; });
  const [a,b] = await Promise.all([read(),read()]);
  const first = a.getWorksheet('test').getCell('A1');
  first.fill.fgColor.argb = 'FF000000';
  first.value.result = 99;
  const second = b.getWorksheet('test').getRow(1).getCell(1);
  assert.equal(second.fill.fgColor.argb,'FFFF0000');
  assert.equal(second.value.result,2);
  assert.equal(b.getWorksheet('test').getColumn('A').width,19);
  assert.equal(b.getWorksheet('missing'),undefined);
  assert.equal(parses,1);
});

// ExcelJS serializes an explicitly empty fill as no fill. Both render
// identically in Excel/WPS; keep strict comparisons for actual solid colors.
const visibleFill = (fill) => !fill || fill.pattern === 'none'
  ? { type:'pattern', pattern:'none' }
  : fill;
const cellText = (cell) => {
  const value=cell.value;
  return String(value && typeof value === 'object' ? value.result ?? value.text ?? '' : value ?? '').trim();
};
test('Workbook1.xlsx is the one approved source for all six process sheets', async () => {
  assert.ok(fs.existsSync(source),'The six-sheet workbook must be checked into backend/templates');
  const original = await readOriginal();
  for (const [code,form] of cases) {
    assert.equal(form.file,'Workbook1.xlsx',code);
    const sheet = original.getWorksheet(form.sheet);
    assert.ok(sheet,'Missing source sheet for '+code);
    assert.ok(cellText(sheet.getCell(form.header,1)).toUpperCase()==='STT',code+' header');
  }
});
for (const [code,form] of cases) {
  test(code+' export preserves only its matching Workbook1 sheet and no sample data',async () => {
    const built = await buildProcessWorkbookLocal({
      date:'2026-11-01',processCode:code,
      payload:{yearMonth:'2026-11',dataSource:'tidb.production_reports.approved',processes:{}}
    });
    assert.equal(built.templateKind,'workbook1-sheet');
    const exported = new ExcelJS.Workbook();
    await exported.xlsx.load(built.buffer);
    const visible = exported.worksheets.filter(s=>!s.name.startsWith('_KTC_'));
    assert.deepEqual(visible.map(s=>s.name),code === 'GC' ? [form.sheet,'TAY MÁY CẮT LỒNG'] : [form.sheet]);
    const sheet = exported.getWorksheet(form.sheet);
    assert.equal(String(sheet.getCell(form.header,1).value).trim().toUpperCase(),'STT');
    assert.equal(sheet.getCell(form.first,3).value,null,'Sample employee data must be removed');
    assert.equal(built.processCode,code);
    const sync = exported.getWorksheet('_KTC_SYNC');
    assert.ok(sync, code+' sync metadata exists');
    assert.equal(sync.state, 'veryHidden');
    const meta = JSON.parse(String(sync.getCell('A1').value));
    assert.equal(meta.sheetName, sheet.name, code+' metadata points to actual exported sheet');
    assert.equal(meta.processCode, code);
    assert.equal(meta.yearMonth, '2026-11');
    assert.equal(sync.rowCount, 2, code+' empty export has no report IDs');
  });
}

const defectCodes = { GC:'CAT01', MAI:'MAI_NG_01', DO:'DO_NG_01', XLBV:'XLBV01', EP:'EP01', CAN:'CAN01' };
const firstNgColumns = { GC:'AI', MAI:'AP', DO:'AL', XLBV:'W', EP:'Q', CAN:'Q' };
test('Workbook1 maps approved report rows and each process-specific coded NG column', async () => {
  // Reuse the private immutable reference reader. Each process still
  // exports and reloads its own XLSX, and all per-sheet assertions run unchanged.
  const original = await readOriginal();
  for (const [code,form] of cases) {
    const defectCode = defectCodes[code];
    const report = {
      id:101, work_date:'2026-11-10', created_at:'2026-11-10T10:30:00',
      worker_code:'49-001', full_name:'Nhân viên kiểm thử', shift:'A',
      machine_no:'TEST-01', product_code:'P01', status:'approved',
      dataSource:'production_reports', isApprovedDatabaseRecord:true,
      calculationSnapshot: {
        trainingFactor:1, standard:500, workingTime:12, actualTime:10,
        deductionTime:2, ok:99, allNg:1, countedNg:1, enteredOutput:100,
        adjustedOutput:100, outputPerHour:10, achievement:0.2, ngRate:0.01
      },
      defects:[{defect_type_code:defectCode, defect_type_name:defectCode, defect_quantity:1}],
      deductions:[]
    };
    if(code==='XLBV')Object.assign(report,{process_code:'XLBV',actual_time:10,total_time:12,deduction_time:2,standard_output:500,training_percent_snapshot:100,actual_output:100,tt_ok:99,tt_ng:1});
    const built = await buildProcessWorkbookLocal({
      date:'2026-11-01', processCode:code,
      payload:{yearMonth:'2026-11',dataSource:'tidb.production_reports.approved',
        processes:{[code]:{reports:[report]}}}
    });
    const exported = new ExcelJS.Workbook();
    await exported.xlsx.load(built.buffer);
    const sheet = exported.getWorksheet(form.sheet);
    const sync = exported.getWorksheet('_KTC_SYNC');
    assert.ok(sync, code+' sync metadata exists');
    assert.equal(sync.state, 'veryHidden');
    assert.equal(JSON.parse(String(sync.getCell('A1').value)).sheetName, sheet.name);
    assert.equal(sync.rowCount, 3, code+' exactly one report metadata row');
    assert.equal(sync.getCell('A3').value, 101, code+' report identity preserved');
    const dataRow = form.first;
    if (code === 'MAI') {
      assert.equal(sheet.getCell('J'+dataRow).value, 12, 'Mài J uses approved workingTime');
      assert.equal(sheet.getCell('K'+dataRow).value, 12, 'Mài K must equal J, not approved actualTime');
      assert.equal(sheet.getCell('L'+dataRow).value, 2, 'Mài deduction hours remain separate');
    }
    const originalSheet = original.getWorksheet(form.sheet);
    const originalPink = originalSheet.getCell('B'+(form.first-1)).fill;
    // H onward should not widen merely due to long headers/sample formatting.
    // An empty data column (e.g. H on MÀI) retains its source width.
    for (let col=8;col<=Math.min(sheet.columnCount,20);col++) {
      const hasReportValue = sheet.getRow(dataRow).getCell(col).value !== null &&
        sheet.getRow(dataRow).getCell(col).value !== undefined;
      if (hasReportValue)continue;
      const before=Number(originalSheet.getColumn(col).width)||0;
      const after=Number(sheet.getColumn(col).width)||0;
      assert.ok(after >= Math.min(before,80),
        code+' unused column '+col+' remains legible or is safely width-capped');
      assert.ok(after <= 80,code+' column '+col+' must not be excessively wide');
    }
    assert.deepEqual(sheet.getCell('B'+(form.first-1)).fill,originalPink,code+' pink date row keeps source fill');
    assert.equal(sheet.getCell('C'+dataRow).value,'49-001',code+' employee');
    assert.equal(sheet.getCell(firstNgColumns[code]+dataRow).value,1,code+' coded NG');
    assert.equal(sheet.getCell('A'+(form.first-1)).value,'10/11/2026',code+' date separator');
    assert.equal(sheet.getColumn(2).hidden,true,code+' submission-time column hidden');
    const workingField = Object.entries(form.fields).find(([,key]) => key === 'workingTime')?.[0];
    const actualField = Object.entries(form.fields).find(([,key]) => key === 'actualTime')?.[0];
    const outputField = Object.entries(form.fields).find(([,key]) => key === 'output')?.[0];
    const hourlyField = Object.entries(form.fields).find(([,key]) => key === 'outputPerHour')?.[0];
    if (workingField && actualField) {
      assert.equal(sheet.getCell(actualField+dataRow).value, ['CAN','EP'].includes(code) ? 10 : 12,
        code+' actual time follows process-specific net/gross contract');
      assert.equal(sheet.getCell(workingField+dataRow).value, 12,
        code+' source working time remains unchanged');
      assert.equal(sheet.getColumn(actualField).hidden, !['CAN','EP'].includes(code),
        code+' distinct productive hours stay visible; mirrored time stays hidden');
      if (hourlyField && outputField) {
        const rate = sheet.getCell(hourlyField+dataRow).value;
        assert.equal(typeof rate.formula, 'string', code+' hourly productivity must be an Excel formula');
        assert.ok(rate.formula.includes(outputField+dataRow+'/'+(['CAN','EP'].includes(code)?actualField:workingField)+dataRow),
          code+' productivity uses visible working-time column '+workingField);
        assert.ok(Math.abs(rate.result - 100/(['CAN','EP'].includes(code)?10:12)) < 1e-9,
          code+' cached productivity uses 100 output divided by 12 visible hours');
      }
    }
    const columnNumber = (letters) => letters.split('').reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
    // The last NG column is not always the rightmost valid column:
    // ÉP keeps working time/note at AG:AH; CÁN keeps working time at AA.
    const expectedLastCol = Math.max(
      ...Object.keys(form.fields).map(columnNumber),
      ...(form.defects ? [columnNumber(form.defects[1])] : []),
      ...(form.deductions ? [columnNumber(form.deductions[1])] : []),
      ...(code === 'MAI' ? [columnNumber('AW')] : [])
    );
    const syncColumns = JSON.parse(String(sync.getCell('A1').value)).columns;
    const idColumn = syncColumns.find(field => field.key === 'id');
    const appended = ['CAN','XLBV'].includes(code) ? 2 : 1;
    if (['CAN','XLBV'].includes(code)) {
      const note = syncColumns.find(field => field.key === 'note');
      assert.ok(note, 'CAN note is a mapped permitted field');
      assert.equal(note.index, expectedLastCol+1);
      assert.equal(sheet.getCell(form.header,note.index).value,'Ghi chú');
      assert.equal(sheet.getColumn(note.index).hidden,false);
      assert.ok(syncColumns.filter(field=>field.key==='note').length===1);
    }
    assert.equal(idColumn.index, expectedLastCol+appended, code+' sync ID follows original layout and permitted CAN note');
    assert.equal(sheet.columnCount,expectedLastCol+appended,code+' no unused columns beyond sync ID');
    assert.equal(sheet.getColumn(idColumn.index).hidden,true);
    assert.equal(sheet.getCell(dataRow,idColumn.index).value,101);
    assert.equal(sheet.getCell(form.header,idColumn.index).value,'_KTC_REPORT_ID');
    // Inspect row models without creating a cell beyond the table edge.
    // ExcelJS may return undefined for a missing cell's hasStyle.
    for (const rowIndex of [form.first-1,dataRow]) {
      const outside=sheet.getRow(rowIndex)._cells?.[expectedLastCol+appended];
      assert.ok(!outside?.hasStyle,code+' no styled cell beyond right edge at row '+rowIndex);
      assert.ok(!outside?.value,code+' no value beyond right edge at row '+rowIndex);
    }
    const dateCol = Object.entries(form.fields).find(([,key])=>key==='date')?.[0];
    assert.ok(dateCol,code+' must have the work-date column');
    assert.equal(sheet.getCell(dateCol+dataRow).value?.toISOString().slice(0,10),'2026-11-10',code+' work date has no timezone shift');
    assert.ok(sheet.getColumn(1).width >= 16,code+' date separator column is wide enough');
    assert.ok(sheet.getColumn(dateCol).width >= 16,code+' work-date column is wide enough');
    assert.equal(sheet.getCell(dateCol+dataRow).numFmt,'dd/mm/yyyy',code+' work-date display format');
    const trainingColumn=Object.entries(form.fields).find(([,field])=>field==='training')?.[0];
    if(trainingColumn){
      const trainingCell=sheet.getCell(trainingColumn+dataRow);
      assert.equal(trainingCell.value,code==='XLBV'?null:1,code+' training ratio stays 1 for 100% when resolved');
      assert.equal(trainingCell.numFmt,'0%',code+' training displays as 100%, not 100.00%');
    }

    const visibleTime = ['CAN','EP'].includes(code) ? actualField : (workingField || actualField);
    const stdCol = Object.entries(form.fields).find(([,key]) => key === 'standard')?.[0]
      || Object.entries(form.fields).find(([,key]) => key === 'expectedOutput')?.[0];
    if (code==='XLBV' && stdCol) assert.equal(sheet.getCell(stdCol+dataRow).value,null,'legacy XLBV target unavailable');
    if (code!=='XLBV' && visibleTime && stdCol) {
      const standardCell = sheet.getCell(stdCol+dataRow);
      assert.equal(typeof standardCell.value.formula, 'string',code+' target standard is a formula');
      assert.ok(standardCell.value.formula.includes('*'+visibleTime+dataRow),
        code+' total target standard multiplies hourly DB standard by process-specific productive hours');
      assert.equal(standardCell.value.result, 500*(['CAN','EP'].includes(code) ? 10 : workingField ? 12 : 10),
        code+' standard target is 500 SP/h x the required productive time');
    }
    // The company's data presentation rule keeps fractions only for hours.
    const outputCol=Object.entries(form.fields).find(([,key])=>key==='output')?.[0];
    const hourlyCol=Object.entries(form.fields).find(([,key])=>key==='outputPerHour')?.[0];
    if(stdCol) assert.equal(sheet.getCell(stdCol+dataRow).numFmt,code==='CAN'?'#,##0.##':'#,##0',
      code+' total standard is whole pieces, never decimal SP/h');
    if(outputCol) assert.equal(sheet.getCell(outputCol+dataRow).numFmt,code==='CAN'?'#,##0.##':'#,##0',
      code+' output quantity is a whole number');
    if(hourlyCol) assert.equal(sheet.getCell(hourlyCol+dataRow).numFmt,code==='CAN'?'#,##0.##':'#,##0',
      code+' output/hour displays without decimal digits');
    const timeFields=Object.entries(form.fields).filter(([,key])=>/(?:time|hours|minutes|duration)/i.test(key));
    assert.ok(timeFields.length,code+' has time columns');
    for(const [letter] of timeFields){
      const originalWidth=originalSheet.getColumn(letter).width;
      if (!sheet.getColumn(letter).hidden) {
        assert.ok(sheet.getColumn(letter).width >= 10,
          code+' visible time column shows 12.00 and padding: '+letter);
        assert.ok(sheet.getColumn(letter).width <= 80,
          code+' column width is bounded for readable export: '+letter);
      }
      const cell=sheet.getCell(letter+dataRow);
      if(typeof cell.value==='number')
        assert.equal(cell.numFmt,'#,##0.00',code+' time displays with 2 decimals: '+letter);
    }

    for (const [column,key] of Object.entries(form.fields)) {
      if (key !== 'achievement' && key !== 'ngRate') continue;
      const cell=sheet.getCell(column+dataRow);
      assert.equal(cell.numFmt,'0%',code+' '+key+' is displayed as whole percent');
      if (code==='XLBV' && key==='achievement') {
        assert.equal(cell.value,null,'unresolved XLBV achievement has no formula');
        assert.ok(!['FFFF5252','FFC6E0B4','FFFFE699'].includes(cell.fill?.fgColor?.argb),'no inferred achievement band');
        continue;
      }
      if (key === 'achievement') {
        assert.equal(cell.value.result, 100/(500*(['CAN','EP'].includes(code) ? 10 : workingField ? 12 : 10)),
          code+' achievement uses output / total standard');
        assert.match(cell.value.formula,/\//,code+' achievement stays a native Excel formula');
      } else assert.equal(cell.value,0.01,code+' NG percentage remains a numeric ratio');
      assert.equal(cell.fill?.fgColor?.argb,key==='achievement' ? 'FFFF5252' : 'FFC6E0B4',
        code+' '+key+' matches Gia công color thresholds');
    }
    for (const col of [1,3,Math.min(sheet.columnCount,16)]) {
      const header=sheet.getRow(form.header).getCell(col);
      assert.equal(header.alignment?.horizontal,'center',code+' header centered horizontally');
      assert.equal(header.alignment?.vertical,'middle',code+' header centered vertically');
      assert.equal(header.alignment?.wrapText,true,code+' header wraps');
    }
    assert.ok(sheet.getColumn(4).width >= 'Nhân viên kiểm thử'.length+4,
      code+' worker name fits without clipping');
    for (const position of [[form.header,1],[form.first-1,1],[dataRow,3],[dataRow,Math.max(...Object.keys(form.fields).map(c=>c.split('').reduce((n,v)=>n*26+v.charCodeAt(0)-64,0)))]]) {
      const cell=sheet.getRow(position[0]).getCell(position[1]);
      assert.equal(cell.font?.name,'Times New Roman',code+' font name '+position);
      assert.equal(cell.font?.size,12,code+' font size '+position);
    }
  }
});

test('MÀI: repeated days share the same pink separator and table ends after data', async () => {
  const makeReport = (id, workDate) => ({
    id, work_date:workDate, created_at:workDate+'T10:00:00',
    worker_code:'49-001',full_name:'Kiểm thử',shift:'A',
    dataSource:'production_reports',isApprovedDatabaseRecord:true,
    calculationSnapshot: {
      trainingFactor:1,standard:100,workingTime:8,actualTime:8,deductionTime:0,
      ok:10,allNg:0,countedNg:0,enteredOutput:10,adjustedOutput:10,
      outputPerHour:1.25,achievement:0.1,ngRate:0
    },defects:[],deductions:[]
  });
  const original = await readOriginal();
  const sourcePink = original.getWorksheet('Mài').getCell('A2').fill;
  const sourceDataSheet = original.getWorksheet('Mài');
  const built = await buildProcessWorkbookLocal({
    date:'2026-11-01',processCode:'MAI',
    payload:{
      yearMonth:'2026-11',dataSource:'tidb.production_reports.approved',
      processes:{MAI:{reports:[makeReport(1,'2026-11-06'),makeReport(2,'2026-11-08')]}}
    }
  });
  const result = new ExcelJS.Workbook();
  await result.xlsx.load(built.buffer);
  const sheet = result.getWorksheet('Mài');
  assert.equal(sheet.getCell('A2').value,'06/11/2026');
  assert.equal(sheet.getCell('A4').value,'08/11/2026');
  assert.deepEqual(sheet.getCell('A2').fill,sourcePink);
  for (const row of [2,4]) {
    for (const col of [1,3,10,25,48]) {
      assert.deepEqual(sheet.getRow(row).getCell(col).fill,sourcePink,
        'Pink fill at row '+row+' column '+col);
    }
  }
  assert.equal(sheet.getCell('C3').value,'49-001');
  assert.equal(sheet.getCell('C5').value,'49-001');
  for (const row of [3,5]) {
    for (const col of [1,3,9,10,11,25,48]) {
      const expected = sourceDataSheet.getRow(3).getCell(col).fill;
      const actual = sheet.getRow(row).getCell(col).fill;
      assert.deepEqual(visibleFill(actual),visibleFill(expected),'Normal source column fill at data row '+row+' col '+col);
      assert.notDeepEqual(actual,sourcePink,'Data row '+row+' col '+col+' must never become pink');
    }
  }
  assert.equal(sheet.rowCount,5,'No styled empty source rows remain');
  assert.match(sheet.pageSetup.printArea,/5$/,'Print range ends with last actual report');
  for (const row of [2,3,4,5]) {
    for (const col of [1,3,10,36,48]) {
      const border=sheet.getRow(row).getCell(col).border;
      for (const edge of ['top','bottom','left','right'])
        assert.ok(border?.[edge]?.style, 'Complete grid at MAI '+row+':'+col+' '+edge);
    }
  }
  // KTC's Gia công threshold colors are written to the data cell itself;
  // template CF must not override these fixed company-wide colors.
  assert.equal(sheet.getCell('AJ3').fill?.fgColor?.argb,'FFFF5252');
  assert.equal(sheet.getCell('AJ5').fill?.fgColor?.argb,'FFFF5252');
  assert.ok(!(sheet.conditionalFormattings||[]).some(entry=>/^AJ\\d/.test(String(entry.ref))),
    'No original MÀI %TT rule may override KTC shared palette');
});

test('ĐO: only day separators are pink, all report rows use original per-column palette',async () => {
  const createReport=(id,date)=>({
    id,work_date:date,created_at:date+'T09:00:00',worker_code:'4093',full_name:'Kiểm thử',
    dataSource:'production_reports',isApprovedDatabaseRecord:true,shift:'A',
    calculationSnapshot:{trainingFactor:1,standard:12.5,workingTime:8,actualTime:6,
      deductionTime:2,ok:100,allNg:0,countedNg:0,enteredOutput:100,
      adjustedOutput:100,outputPerHour:16.67,achievement:1,ngRate:0},
    defects:[],deductions:[]
  });
  const original = await readOriginal();
  const sample=original.getWorksheet('Đo');
  const built=await buildProcessWorkbookLocal({
    date:'2026-11-01',processCode:'DO',
    payload:{yearMonth:'2026-11',dataSource:'tidb.production_reports.approved',
      processes:{DO:{reports:[createReport(1,'2026-11-07'),createReport(2,'2026-11-08')]}}}
  });
  const output=new ExcelJS.Workbook();
  await output.xlsx.load(built.buffer);
  const sheet=output.getWorksheet('Đo');
  assert.equal(sheet.rowCount,5);
  assert.equal(sheet.getCell('A2').value,'07/11/2026');
  assert.equal(sheet.getCell('A4').value,'08/11/2026');
  for(const row of [2,4])for(const col of [1,3,9,10,11,25]){
    assert.deepEqual(sheet.getRow(row).getCell(col).fill,sample.getCell('A2').fill,
      'Day separator pink at '+row+':'+col);
  }
  for(const row of [2,3,4,5])for(const col of [1,3,9,10,11,25]){
    const border=sheet.getRow(row).getCell(col).border;
    for(const edge of ['top','bottom','left','right'])
      assert.ok(border?.[edge]?.style,'Complete grid at DO '+row+':'+col+' '+edge);
  }
  assert.equal(sheet.getCell('AF3').fill?.fgColor?.argb,'FFC6E0B4');
  assert.equal(sheet.getCell('AF5').fill?.fgColor?.argb,'FFC6E0B4');
  assert.ok(!(sheet.conditionalFormattings||[]).some(entry=>/^AF\\d/.test(String(entry.ref))),
    'No original ĐO %TT rule may override KTC shared palette');
  for(const row of [3,5])for(const col of [1,3,9,10,11,25]){
    const fill=sheet.getRow(row).getCell(col).fill;
    assert.deepEqual(visibleFill(fill),visibleFill(sample.getRow(3).getCell(col).fill),
      'Data retains original color at '+row+':'+col);
    assert.notDeepEqual(fill,sample.getCell('A2').fill,
      'Data must not become pink at '+row+':'+col);
  }
});

test('All six Workbook1 forms use Gia công percentage bands at thresholds',async () => {
  const scenarios=[
    {achievement:1.00,ngRate:0.01,achievementColor:'FFC6E0B4',ngColor:'FFC6E0B4'},
    {achievement:0.90,ngRate:0.03,achievementColor:'FFFFE699',ngColor:'FFFFE699'},
    {achievement:0.8999,ngRate:0.0301,achievementColor:'FFFF5252',ngColor:'FFFF5252'}
  ];
  for (const [code,form] of cases) {
    const reports=scenarios.map((scenario,index)=>({
      id:301+index,work_date:'2026-11-10',
      worker_code:'49-001',full_name:'Kiểm thử',shift:'A',
      isApprovedDatabaseRecord:true,dataSource:'production_reports',
      calculationSnapshot:{
        trainingFactor:1,standard:100/(8*scenario.achievement),workingTime:8,actualTime:8,
        deductionTime:0,ok:100,allNg:1,countedNg:1,enteredOutput:100,
        adjustedOutput:100,outputPerHour:12.5,
        achievement:scenario.achievement,ngRate:scenario.ngRate
      },defects:[],deductions:[]
    }));
    const built=await buildProcessWorkbookLocal({
      date:'2026-11-01',processCode:code,
      payload:{yearMonth:'2026-11',dataSource:'tidb.production_reports.approved',
        processes:{[code]:{reports}}}
    });
    const workbook=new ExcelJS.Workbook();
    await workbook.xlsx.load(built.buffer);
    const sheet=workbook.getWorksheet(form.sheet);
    for(const [letter,field] of Object.entries(form.fields)) {
      if (field!=='achievement' && field!=='ngRate')continue;
      for (const [index,scenario] of scenarios.entries()) {
        const row=form.first+index;
        const cell=sheet.getCell(letter+row);
        assert.equal(cell.numFmt,'0%',code+' '+field+' whole percent format');
        if(code==='XLBV' && field==='achievement'){
          assert.equal(cell.value,null);assert.ok(!['FFFF5252','FFC6E0B4','FFFFE699'].includes(cell.fill?.fgColor?.argb));continue;
        }
        assert.equal(cell.fill?.fgColor?.argb,field==='achievement'
          ?scenario.achievementColor:scenario.ngColor,code+' '+field+' color band '+index);
      }
    }
  }
});


for(const code of ['K1','K2']){
 test(code+' owner resolved-hours historical target and corrected quantities survive XLSX round-trip',async()=>{
  const {FORMS}=require('../electron/originalProcessExcelTemplate.cjs');
  const {calculateProductionMetrics}=require('../electron/productionCalculationEngine.cjs');
  const form=FORMS[code];
  for(const [ok,ng] of [[185,15],[190,10]]){
   const report={id:9001,process_code:code,operation_mode:'MANUAL',status:'approved',work_date:'2026-12-01',worker_code:'SYNTH-INSPECT',full_name:'Synthetic inspection',product_name:'SYNTH-X',shift:'A',total_time:5,actual_time:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,training_percent:100,tt_ok:ok,tt_ng:ng,actual_output:200,defects:[],deductions:[],dataSource:'production_reports',isApprovedDatabaseRecord:true};
   const m=calculateProductionMetrics(report);
   assert.deepEqual([m.workingTime,m.actualTime,m.deductionTime,m.plannedOutput,m.adjustedOutput,m.ok,m.allNg,m.achievement],[5,4,2,200,200,ok,ng,1]);
   const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:code,payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{[code]:{reports:[report]}}}});
   const book=new ExcelJS.Workbook();await book.xlsx.load(built.buffer);
   const sheet=book.getWorksheet(form.sheet);assert.ok(sheet);
   const col=key=>Object.entries(form.fields).find(([,v])=>v===key)?.[0];
   // Legacy K1/K2 templates begin with a date separator at form.first.
   // Locate the exported record by the real hidden sync ID, not by layout offset.
   const sync=book.getWorksheet('_KTC_SYNC');assert.ok(sync);
   const meta=JSON.parse(String(sync.getCell('A1').value));
   assert.equal(meta.sheetName,form.sheet);assert.equal(meta.processCode,code);
   const idColumn=meta.columns.find(field=>field.key==='id');assert.ok(idColumn);
   const matched=[];sheet.eachRow(row=>{if(row.getCell(idColumn.index).value===report.id)matched.push(row.number);});
   assert.equal(matched.length,1,'exactly one report row for the exported ID');
   assert.equal(matched[0],form.first+1,'date separator precedes report row');
   assert.equal(sheet.getCell(form.first,1).value,'01/12/2026');
   assert.equal(sync.getCell('A3').value,report.id);
   const get=key=>{const cell=sheet.getCell(col(key)+matched[0]);return cell.type===ExcelJS.ValueType.Formula?cell.result:cell.value;};
   assert.equal(get('actualTime'),4);assert.equal(get('output'),200);assert.equal(get('ok'),ok);assert.equal(get('ng'),ng);
   assert.equal(get(code==='K1'?'expectedOutput':'standard'),200);assert.equal(get('achievement'),1);
   if(code==='K2'){assert.equal(get('workingTime'),5);assert.equal(get('training'),.5);}
  }
 });
}

test('K2 export preserves explicit F zero or one independently of E and leaves legacy F missing',async()=>{
 const {FORMS}=require('../electron/originalProcessExcelTemplate.cjs');
 for(const f of [undefined,0,1]){
  const report={id:9002,process_code:'K2',operation_mode:'MANUAL',status:'approved',work_date:'2026-12-01',worker_code:'SYNTH-K2',full_name:'Synthetic',product_name:'SYNTH-X',shift:'A',total_time:5,actual_time:f===0?5:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,tt_ok:185,tt_ng:15,actual_output:200,defects:[],deductions:[],extra_data:f===undefined?{}:{k2_shortage_hours:f},dataSource:'production_reports',isApprovedDatabaseRecord:true};
  const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'K2',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{K2:{reports:[report]}}}});
  const book=new ExcelJS.Workbook();await book.xlsx.load(built.buffer);
  const sheet=book.getWorksheet(FORMS.K2.sheet),meta=JSON.parse(book.getWorksheet('_KTC_SYNC').getCell('A1').value),id=meta.columns.find(c=>c.key==='id').index;
  const rows=[];sheet.eachRow(row=>{if(row.getCell(id).value===report.id)rows.push(row);});
  assert.equal(rows.length,1);const row=rows[0];
  assert.equal(row.getCell('F').value,f===undefined?null:f);
  assert.equal(row.getCell('E').value,2);assert.equal(row.getCell('V').value,5);
  if(f===undefined) assert.equal(row.getCell('W').value,report.actual_time);
  else assert.deepEqual(row.getCell('W').value,{formula:'V'+row.number+'-F'+row.number,result:report.actual_time});
  assert.equal(row.getCell('Y').result,report.actual_time*50);
 }
});

test('K2 explicit XLSX round trip retains excluded details and native cached formulas',async()=>{
 const report={id:901,dataSource:'production_reports',isApprovedDatabaseRecord:true,process_code:'K2',work_date:'2026-11-10',worker_code:'SYNTH',full_name:'Synthetic',product_name:'P1',status:'approved',operation_mode:'MANUAL',total_time:5,actual_time:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,tt_ok:185,tt_ng:15,actual_output:200,extra_data:{k2_shortage_hours:1},defects:[{defect_name:'Tái đi CVN',quantity:8},{defect_name:'KQD',quantity:4},{defect_name:'THIẾU LIỆU',quantity:5},{defect_name:'CHỜ XLBV',quantity:10}],deductions:[{deduction_name:'Synthetic E',hours:2}]};
 const built=await buildProcessWorkbookLocal({date:'2026-11-01',processCode:'K2',payload:{yearMonth:'2026-11',dataSource:'tidb.production_reports.approved',processes:{K2:{reports:[report]}}}});
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);const sheet=wb.getWorksheet('KIỂM 2');
 let r;sheet.eachRow((row,i)=>{if(row.getCell('B').value==='SYNTH')r=i;});assert.ok(r);
 const val=c=>sheet.getCell(c+r).value;
 assert.equal(val('F'),1);assert.equal(val('V'),5);assert.deepEqual(val('W'),{formula:'V'+r+'-F'+r,result:4});
 assert.equal(val('E').result,2);assert.equal(val('Y').result,200);assert.equal(val('AA').result,1);assert.equal(val('AD').result,185);assert.equal(val('AE').result,15);
 assert.deepEqual(['CE','CF','CG','CH'].map(val),[8,5,10,4]);
 assert.match(val('AE').formula,/CF\d+:CG\d+/);assert.doesNotMatch(val('AE').formula,/CE\d+|CH\d+/);
});

test('K1 actual template keeps R independent of S; metadata and historical target survive export',async()=>{
 const {FORMS}=require('../electron/originalProcessExcelTemplate.cjs');
 const template=new ExcelJS.Workbook();await template.xlsx.readFile(path.resolve(__dirname,'../../backend/templates/03_MAU_KIEM_1.xlsx'));
 const original=template.getWorksheet(FORMS.K1.sheet);
 assert.equal(original.getCell('R4').isMerged,false);assert.equal(original.getCell('S4').isMerged,false);assert.equal(original.getCell('S4').value,'NS/H');
 const report={id:9011,dataSource:'production_reports',isApprovedDatabaseRecord:true,process_code:'K1',operation_mode:'MANUAL',status:'approved',work_date:'2026-12-01',worker_code:'SYNTH-K1',full_name:'Synthetic',product_name:'P1',total_time:6,actual_time:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,training_percent:100,tt_ok:173,tt_ng:27,actual_output:200,extra_data:{press_date:'2026-11-30',press_box_shift:'B / 01',k1_deduction_work:'Synthetic deduction'},defects:[],deductions:[]};
 const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'K1',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{K1:{reports:[report]}}}});
 const book=new ExcelJS.Workbook();await book.xlsx.load(built.buffer);const sheet=book.getWorksheet(FORMS.K1.sheet);let row;sheet.eachRow(r=>{if(r.getCell('B').value===report.worker_code)row=r;});assert.ok(row);
 assert.equal(row.getCell('F').value,'2026-11-30');assert.equal(row.getCell('H').value,'B / 01');assert.equal(row.getCell('J').value,'Synthetic deduction');
 assert.equal(row.getCell('N').value,4);assert.equal(row.getCell('O').result,200);assert.equal(row.getCell('Q').result,1);assert.equal(row.getCell('S').result,50);assert.equal(row.getCell('U').value,27);assert.equal(row.getCell('R').isMerged,false);
});

test('mixed K2 workbook preserves legacy, explicit zero and explicit one independently',async()=>{const defects=[{defect_name:'Tái đi CVN',quantity:8},{defect_name:'KQD',quantity:4},{defect_name:'THIẾU LIỆU',quantity:5},{defect_name:'CHỜ XLBV',quantity:10}];const reports=[undefined,0,1].map((f,i)=>({id:9100+i,dataSource:'production_reports',isApprovedDatabaseRecord:true,process_code:'K2',work_date:'2026-11-10',worker_code:'SYNTH-'+i,full_name:'Synthetic',product_name:'P1',status:'approved',operation_mode:'MANUAL',total_time:f===undefined?6:4+f,actual_time:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,tt_ok:f===undefined?173:185,tt_ng:f===undefined?27:15,actual_output:200,extra_data:f===undefined?{}:{k2_shortage_hours:f},defects,deductions:[{deduction_name:'Synthetic E',hours:2}]}));const built=await buildProcessWorkbookLocal({date:'2026-11-01',processCode:'K2',payload:{yearMonth:'2026-11',dataSource:'tidb.production_reports.approved',processes:{K2:{reports}}}});const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);const sheet=wb.getWorksheet('KIỂM 2');for(const [i,report] of reports.entries()){let row;sheet.eachRow(r=>{if(r.getCell('B').value===report.worker_code)row=r;});assert.ok(row);const value=c=>{const v=row.getCell(c).value;return v&&typeof v==='object'&&'formula' in v?v.result:v;};assert.equal(value('F'),i===0?null:i-1);assert.equal(value('W'),4);assert.equal(value('E'),2);assert.equal(value('Y'),200);assert.equal(value('AE'),report.tt_ng);assert.deepEqual(['CE','CF','CG','CH'].map(value),[8,5,10,4]);if(i>0){assert.equal(row.getCell('W').formula,'V'+row.number+'-F'+row.number);assert.match(row.getCell('AE').formula,/CF\d+:CG\d+/);}}});

test('K2 empty workbook registers F in the sync contract',async()=>{const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'K2',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{}}});const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);const meta=JSON.parse(String(wb.getWorksheet('_KTC_SYNC').getCell('A1').value));assert.equal(meta.columns.filter(c=>c.key==='extra:k2_shortage_hours').length,1);assert.equal(meta.columns.find(c=>c.key==='extra:k2_shortage_hours').index,6);assert.equal(built.columnContract.cols['extra:k2_shortage_hours'],6);});

test('CAN approved kg round-trip preserves decimal output, NG details and format',async()=>{const report={id:9123,process_code:'CAN',operation_mode:'MACHINE',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,work_date:'2026-12-01',worker_code:'SYNTH-CAN',full_name:'Synthetic CAN',product_name:'P1',machine_no:'M1',shift:'A',total_time:2,actual_time:2,deduction_time:0,standard_output:10,training_percent_snapshot:100,tt_ok:'12.35',tt_ng:'0.15',actual_output:'12.50',defects:[{defect_type_code:'CAN01',defect_type_name:'CAN01',defect_quantity:.15}],deductions:[]};const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'CAN',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{CAN:{reports:[report]}}}});const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);const sheet=wb.getWorksheet(WORKBOOK1_FORMS.CAN.sheet);let row;sheet.eachRow(r=>{if(r.getCell('C').value===report.worker_code)row=r;});assert.ok(row);assert.equal(row.getCell('K').value,12.5);assert.equal(row.getCell('O').value,.15);assert.equal(row.getCell('Q').value,.15);assert.equal(row.getCell('K').numFmt,'#,##0.##');});


test('EP workbook sync metadata keeps historical training, integer quantities and worker net hours',async()=>{
 const report={id:9321,process_id:7,process_code:'EP',operation_mode:'MACHINE',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,work_date:'2026-12-01',updated_at:'2026-12-02T00:00:00Z',worker_code:'SYNTH-EP',full_name:'Synthetic EP',product_name:'P1',machine_no:'M1',shift:'A',total_time:3,actual_time:2,deduction_time:1,standard_output:10,training_percent_snapshot:50,training_percent:100,tt_ok:14,tt_ng:1,actual_output:15,defects:[{defect_type_id:12,defect_code:'EP01',quantity:1}],deductions:[]};
 const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'EP',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{EP:{reports:[report]}}}});
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
 const sync=wb.getWorksheet('_KTC_SYNC');assert.equal(sync.getCell('A3').value,report.id);const original=JSON.parse(String(sync.getCell('D3').value));
 assert.equal(original.training_percent,50);assert.equal(original.actual_time,2);assert.equal(original.tt_ok,14);assert.deepEqual(original.defects,[{defect_type_id:12,quantity:1}]);
});


test('CAN Excel sync normalization preserves kg edits, hidden details and metadata comparison',()=>{
 const {normalizeEditable,fieldValue,mergeEditableDetails}=require('../electron/excelDbSync.cjs')._private;
 const columns=[{key:'ok',index:1},{key:'defect:11',index:2,typeId:11}];
 const original={tt_ok:12.35,defects:[{defect_type_id:11,quantity:.15},{defect_type_id:12,quantity:.2}]};
 const current={ok:12.35,'defect:11':.15};
 const unchanged=normalizeEditable(current,columns,'MACHINE',original,'CAN');
 assert.equal(unchanged.tt_ok,12.35);
 assert.deepEqual(unchanged.defects,original.defects);
 assert.deepEqual(fieldValue('defects',unchanged.defects,'CAN'),fieldValue('defects',original.defects,'CAN'));
 const edited=normalizeEditable({ok:'12,45','defect:11':{formula:'0.10',result:.1}},columns,'MACHINE',original,'CAN');
 assert.equal(edited.tt_ok,12.45);
 assert.deepEqual(edited.defects,[{defect_type_id:11,quantity:.1},{defect_type_id:12,quantity:.2}]);
 assert.equal(fieldValue('tt_ok','12.35','CAN'),12.35);
 assert.throws(()=>normalizeEditable({ok:12.351},columns,'MACHINE',original,'CAN'),/hai chữ số/);
 assert.throws(()=>normalizeEditable({ok:12.35,'defect:11':.151},columns,'MACHINE',original,'CAN'),/hai chữ số/);
 assert.equal(normalizeEditable({ok:12,'defect:11':1},columns,'MACHINE',{},'EP').tt_ok,12);
 assert.deepEqual(mergeEditableDetails({'defect:11':1},columns,'defect:',[],'defect_type_id','quantity',true),[{defect_type_id:11,quantity:1}]);
});


test('XLBV Excel sync keeps whole quantities and rejects fractional input without rounding',()=>{
 const {normalizeEditable,fieldValue}=require('../electron/excelDbSync.cjs')._private;
 const columns=[{key:'ok'},{key:'defect:12',typeId:12}];
 const original={tt_ok:14,defects:[{defect_type_id:12,quantity:1}]};
 const valid=normalizeEditable({ok:14,'defect:12':1},columns,'MANUAL',original,'XLBV');
 assert.equal(valid.tt_ok,14);assert.deepEqual(valid.defects,original.defects);
 assert.equal(normalizeEditable({ok:'14.00','defect:12':0},columns,'MANUAL',original,'XLBV').tt_ok,14);
 for(const value of [12.5,-1,'invalid',true,Number.MAX_SAFE_INTEGER+1]){
  assert.throws(()=>normalizeEditable({ok:value,'defect:12':1},columns,'MANUAL',original,'XLBV'),/số nguyên/);
  assert.throws(()=>normalizeEditable({ok:14,'defect:12':value},columns,'MANUAL',original,'XLBV'),/số nguyên/);
 }
 assert.deepEqual(fieldValue('defects',original.defects,'XLBV'),original.defects);
});


test('SX3 Excel sync preserves integer OK/NG and rejects fractional or invalid input',()=>{
 const {normalizeEditable,fieldValue}=require('../electron/excelDbSync.cjs')._private;
 const columns=[{key:'ok'},{key:'defect:12',typeId:12}],original={tt_ok:14,defects:[{defect_type_id:12,quantity:1}]};
 const valid=normalizeEditable({ok:'14.00','defect:12':1},columns,'MANUAL',original,'SX3');assert.equal(valid.tt_ok,14);assert.deepEqual(valid.defects,original.defects);
 for(const value of [12.5,-1,'invalid',true,Number.MAX_SAFE_INTEGER+1]){
  assert.throws(()=>normalizeEditable({ok:value,'defect:12':1},columns,'MANUAL',original,'SX3'),/số nguyên/);
  assert.throws(()=>normalizeEditable({ok:14,'defect:12':value},columns,'MANUAL',original,'SX3'),/số nguyên/);
 }
 assert.deepEqual(fieldValue('defects',original.defects,'SX3'),original.defects);
});


test('CAN EP workbook targets reference net worker hours rather than gross time',async()=>{
 for(const code of ['CAN','EP']){
  const report={id:9701,process_code:code,operation_mode:'MACHINE',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,work_date:'2026-12-01',worker_code:'SYNTH-NET',full_name:'Synthetic',product_name:'P1',machine_no:'M1',shift:'A',total_time:3,actual_time:2,deduction_time:1,standard_output:10,training_percent_snapshot:50,tt_ok:code==='CAN'?12.35:14,tt_ng:code==='CAN'?.15:1,actual_output:code==='CAN'?12.5:15,defects:[],deductions:[]};
  const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:code,payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{[code]:{reports:[report]}}}});
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);const sheet=wb.getWorksheet(WORKBOOK1_FORMS[code].sheet);let row;sheet.eachRow(r=>{if(r.getCell('C').value===report.worker_code)row=r;});assert.ok(row);
  const [net,gross,target]=code==='CAN'?['G','AA','J']:['H','AG','K'];
  assert.equal(row.getCell(net).value,2);assert.equal(row.getCell(gross).value,3);assert.equal(row.getCell(target).result,20);assert.ok(row.getCell(target).formula.includes(net+row.number));
 }
});


// This test is run in the CAN-policy disposable MySQL shard, after the
// HTTP test writes its actual approved export payload. Ordinary desktop
// runs retain the existing independent template regressions.
test('CAN disposable database workbook preserves approved accounting',{skip:!process.env.KTC_CAN_WORKBOOK_FIXTURE},async()=>{
 const {payload,reportIds,date}=JSON.parse(fs.readFileSync(process.env.KTC_CAN_WORKBOOK_FIXTURE,'utf8'));
 const built=await buildProcessWorkbookLocal({date,payload,processCode:'CAN'});
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
 const sheet=wb.getWorksheet(WORKBOOK1_FORMS.CAN.sheet),sync=wb.getWorksheet('_KTC_SYNC');
 assert.ok(sheet&&sync);
 const metadata=JSON.parse(String(sync.getCell('A1').value));
 const idCol=metadata.columns.find(x=>x.key==='id').index;
 const rows=[];
 sheet.eachRow(row=>{if(reportIds.includes(Number(row.getCell(idCol).value)))rows.push(row);});
 assert.equal(rows.length,4);
 assert.equal(new Set(rows.map(r=>Number(r.getCell(idCol).value))).size,4);
 const cellValue=cell=>Number(typeof cell.value==='object'&&cell.value!==null?cell.value.result:cell.value);
 const sum=col=>rows.reduce((n,row)=>n+cellValue(row.getCell(col)),0);
 assert.equal(Math.round(sum('K')*100),5045);
 assert.equal(Math.round(sum('O')*100),15);
 assert.equal(Math.round((sum('K')-sum('O'))*100),5030);
 assert.equal(sum('G'),4);assert.equal(sum('AA'),4.5);
 assert.equal(sum('J'),400);
 assert.equal(Math.round((sum('AA')-sum('G'))*100),50);
 assert.ok(Math.abs(sum('K')/sum('J')-.126125)<1e-10);
 for(const row of rows){
  const id=Number(row.getCell(idCol).value);
  const source=payload.processes.CAN.reports.find(r=>Number(r.id)===id);
  assert.ok(source);
  assert.equal(cellValue(row.getCell('K')),Number(source.actual_output));
  assert.equal(cellValue(row.getCell('G')),Number(source.actual_time));
  assert.equal(cellValue(row.getCell('AA')),Number(source.total_time));
  assert.equal(row.getCell('K').numFmt,'#,##0.##');
  assert.equal(row.getCell('O').numFmt,'#,##0.##');
  assert.match(row.getCell('J').value.formula,new RegExp('100\\*G'+row.number+'(?:[,)]|$)'));
  assert.equal(cellValue(row.getCell('J')),Number(source.standard_output)*Number(source.actual_time));
  assert.match(row.getCell('L').value.formula,/K\d+\/J\d+/);
  assert.ok(Math.abs(cellValue(row.getCell('L'))-Number(source.actual_output)/(Number(source.standard_output)*Number(source.actual_time)))<1e-10);
 }
 const legacyPayload=structuredClone(payload);
 for(const report of legacyPayload.processes.CAN.reports){delete report.process_code;report.process_id=60002;}
 const legacy=await buildProcessWorkbookLocal({date,payload:legacyPayload,processCode:'CAN'});
 const legacyBook=new ExcelJS.Workbook();await legacyBook.xlsx.load(legacy.buffer);
 const legacySheet=legacyBook.getWorksheet(WORKBOOK1_FORMS.CAN.sheet);
 for(const row of rows)for(const col of ['G','J','K','L','O','AA'])assert.deepEqual(legacySheet.getCell(col+row.number).value,row.getCell(col).value,'legacy CAN '+col);
 const originalMetaRows=[];
 sync.eachRow((row,index)=>{if(index>=3)originalMetaRows.push(JSON.parse(String(row.getCell(4).value)));});
 assert.ok(originalMetaRows.some(x=>x.defects.some(d=>Number(d.quantity)===.15)),'fractional NG retained in sync snapshot');
 console.log('CAN DB/API/XLSX parity: 4 approved rows, 50.45 kg, NG 0.15 kg, net 4h, gross 4.5h, plan 400 kg');
});


test('EP disposable database workbook preserves approved accounting',{skip:!process.env.KTC_EP_WORKBOOK_FIXTURE},async()=>{
 const {payload,reportIds,date}=JSON.parse(fs.readFileSync(process.env.KTC_EP_WORKBOOK_FIXTURE,'utf8'));
 for(const legacy of [false,true]){
  const sourcePayload=structuredClone(payload);
  if(legacy)for(const report of sourcePayload.processes.EP.reports){delete report.process_code;report.process_id=60003;}
  const built=await buildProcessWorkbookLocal({date,payload:sourcePayload,processCode:'EP'});
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
  const sheet=wb.getWorksheet(WORKBOOK1_FORMS.EP.sheet),sync=wb.getWorksheet('_KTC_SYNC');
  const meta=JSON.parse(String(sync.getCell('A1').value)),idCol=meta.columns.find(x=>x.key==='id').index;
  const rows=[];sheet.eachRow(row=>{if(reportIds.includes(Number(row.getCell(idCol).value)))rows.push(row);});
  assert.equal(rows.length,1);
  const r=rows[0];
  assert.deepEqual(['G','H','L','P','AG'].map(col=>r.getCell(col).value),[.5,2.5,100,3,3]);
  assert.equal(r.getCell('K').result,250);assert.ok(r.getCell('K').formula.includes('100*H'+r.number));
  assert.equal(r.getCell('M').result,.4);assert.ok(r.getCell('M').formula.includes('L'+r.number+'/K'+r.number));
  for(const col of ['K','L','P'])assert.equal(r.getCell(col).numFmt,'#,##0');
  const original=JSON.parse(String(sync.getCell('D3').value));
  assert.equal(original.tt_ok,97);assert.equal(original.defects.reduce((n,x)=>n+Number(x.quantity),0),3);
  assert.equal(original.deductions.reduce((n,x)=>n+Number(x.hours),0),.5);
 }
 console.log('EP DB/API/XLSX parity: 100 pieces, OK 97, NG 3, net 2.5h, gross 3h, plan 250, legacy 60003');
});


test('CAN legacy empty operation type and null represent the same absent value',()=>{
 const {fieldValue,normalizeEditable}=require('../electron/excelDbSync.cjs')._private;
 assert.equal(fieldValue('operation_type','','CAN'),null);
 assert.equal(fieldValue('operation_type',null,'CAN'),null);
 assert.equal(fieldValue('operation_type','CUT','CAN'),'CUT');
 const legacy=normalizeEditable({},[], 'MACHINE',{operation_type:''},'CAN');
 assert.equal(fieldValue('operation_type',legacy.operation_type,'CAN'),null);
 assert.notEqual(fieldValue('operation_type','CUT','CAN'),fieldValue('operation_type',null,'CAN'));
});


// Test-only score sheet reproduces the owner-confirmed M6:Q6 formula contract,
// against the production Workbook1 renderer's equivalent C/G/J/K columns.
// The original exported workbook is never modified on disk.
test('CAN actual spreadsheet recalculation of monthly owner score',{skip:!process.env.KTC_CAN_WORKBOOK_FIXTURE},async()=>{
 const {payload,reportIds,date,monthlySummaries}=JSON.parse(fs.readFileSync(process.env.KTC_CAN_WORKBOOK_FIXTURE,'utf8'));
 assert.ok(monthlySummaries?.length,'backend SQL monthly summary is mandatory');
 const {execFileSync}=require('node:child_process');
 const os=require('node:os');
 const {pathToFileURL}=require('node:url');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-can-recalc-'));
 try{
  const built=await buildProcessWorkbookLocal({date,payload,processCode:'CAN'});
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
  const source=wb.getWorksheet(WORKBOOK1_FORMS.CAN.sheet),sync=wb.getWorksheet('_KTC_SYNC');
  const meta=JSON.parse(String(sync.getCell('A1').value)),idCol=meta.columns.find(x=>x.key==='id').index;
  const rows=[];source.eachRow(row=>{if(reportIds.includes(Number(row.getCell(idCol).value)))rows.push(row.number);});
  assert.equal(rows.length,reportIds.length);
  const immutable=rows.map(r=>[r,...[idCol,3,7,11,15,27].map(c=>source.getCell(r,c).value)]);
  const baselineMeta=sync.getCell('A1').value;
  const score=wb.addWorksheet('TỔNG ĐIỂM');
  const quoted="'"+source.name.replace(/'/g,"''")+"'";
  const range=c=>quoted+'!$'+c+'$'+Math.min(...rows)+':$'+c+'$'+Math.max(...rows);
  for(const [i,summary] of monthlySummaries.entries()){
   const r=i+6;
   const worker=payload.processes.CAN.reports.find(x=>Number(x.worker_id)===Number(summary.worker_id));
   assert.ok(worker?.worker_code);
   score.getCell('K'+r).value=String(worker.worker_code);
   for(const [target,col] of [['M','G'],['N','J'],['O','K'],['R','O'],['S','AA']]){
    score.getCell(target+r).value={formula:'SUMIF('+range('C')+',K'+r+','+range(col)+')'};
   }
   score.getCell('P'+r).value={formula:'O'+r+'/N'+r};
   score.getCell('Q'+r).value={formula:'IF(P'+r+'>=101%,30,IF(P'+r+'>95%,25,IF(P'+r+'>90%,20,IF(P'+r+'>85%,15,IF(P'+r+'>=80%,10,0)))))'};
   score.getCell('T'+r).value={formula:'O'+r+'-R'+r};
   score.getCell('U'+r).value={formula:'S'+r+'-M'+r};
  }
  // Strip cached results from actual production row formulas as well as score
  // formulas; only the external calculation engine can produce these results.
  for(const r of rows)for(const c of ['J','L','N']){
   const cell=source.getCell(c+r);
   assert.equal(typeof cell.formula,'string');
   cell.value={formula:cell.formula};
  }
  wb.calcProperties.fullCalcOnLoad=true;
  const input=path.join(dir,'CAN.xlsx'),out=path.join(dir,'recalculated');fs.mkdirSync(out);
  await wb.xlsx.writeFile(input);
  const uncached=new ExcelJS.Workbook();await uncached.xlsx.readFile(input);
  assert.equal(uncached.getWorksheet('TỔNG ĐIỂM').getCell('Q6').result,undefined);
  const version=execFileSync('libreoffice',['--version'],{encoding:'utf8'}).trim();
  execFileSync('libreoffice',['-env:UserInstallation='+pathToFileURL(path.join(dir,'profile')).href,'--headless','--convert-to','xlsx','--outdir',out,input],{stdio:'pipe'});
  const result=new ExcelJS.Workbook();await result.xlsx.readFile(path.join(out,'CAN.xlsx'));
  const data=result.getWorksheet(source.name),scores=result.getWorksheet('TỔNG ĐIỂM'),metadata=result.getWorksheet('_KTC_SYNC');
  assert.ok(data&&scores&&metadata);
  assert.equal(metadata.getCell('A1').value,baselineMeta);
  assert.equal(data.getColumn(idCol).hidden,true);
  assert.deepEqual(rows.map(r=>[r,...[idCol,3,7,11,15,27].map(c=>data.getCell(r,c).value)]),immutable);
  const near=(actual,expected,label)=>{assert.equal(typeof actual,'number',label);assert.ok(Math.abs(actual-expected)<1e-8,label+': '+actual+' != '+expected);};
  for(const r of rows){
   const record=payload.processes.CAN.reports.find(x=>Number(x.id)===Number(data.getCell(r,idCol).value));
   near(data.getCell('J'+r).result,Number(record.standard_output)*Number(record.actual_time),'recalculated historical plan');
   near(data.getCell('L'+r).result,Number(record.actual_output)/(Number(record.standard_output)*Number(record.actual_time)),'recalculated row completion');
   near(data.getCell('N'+r).result,Number(record.actual_output)/Number(record.actual_time),'recalculated hourly output');
  }
  for(const [i,m] of monthlySummaries.entries()){
   const r=i+6;
   for(const [c,v] of Object.entries({M:m.actual_time,N:m.planned_output,O:m.actual_output,P:m.percent/100,Q:m.score,R:m.tt_ng,S:m.total_time,T:m.tt_ok,U:m.deduction_time})){
    near(scores.getCell(c+r).result,v,'monthly '+c+r);
   }
  }
  for(const sheet of [data,scores])sheet.eachRow(row=>row.eachCell(cell=>{
   assert.notEqual(cell.type,ExcelJS.ValueType.Error,'formula error '+sheet.name+'!'+cell.address);
   assert.ok(!(cell.result&&typeof cell.result==='object'&&cell.result.error),'cached formula error '+sheet.name+'!'+cell.address);
  }));
  console.log('CAN actual monthly formula recalculation PASS using '+version+' (test-only owner score sheet; not Microsoft Excel 2016)');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('EP actual spreadsheet recalculation of monthly owner score',{skip:!process.env.KTC_EP_ACTIVE_WORKBOOK_FIXTURE},async()=>{
 const {payload,reportIds,date,monthlySummaries}=JSON.parse(fs.readFileSync(process.env.KTC_EP_ACTIVE_WORKBOOK_FIXTURE,'utf8'));
 assert.ok(monthlySummaries?.length,'backend SQL monthly summary is mandatory');
 const {execFileSync}=require('node:child_process');
 const os=require('node:os');
 const {pathToFileURL}=require('node:url');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-ep-recalc-'));
 try{
  const built=await buildProcessWorkbookLocal({date,payload,processCode:'EP'});
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
  const source=wb.getWorksheet(WORKBOOK1_FORMS.EP.sheet),sync=wb.getWorksheet('_KTC_SYNC');
  const meta=JSON.parse(String(sync.getCell('A1').value)),idCol=meta.columns.find(x=>x.key==='id').index;
  const rows=[];source.eachRow(row=>{if(reportIds.includes(Number(row.getCell(idCol).value)))rows.push(row.number);});
  assert.equal(rows.length,reportIds.length);
  const immutable=rows.map(r=>[r,...[idCol,3,8,12,16,33].map(c=>source.getCell(r,c).value)]);
  const baselineMeta=sync.getCell('A1').value;
  const score=wb.addWorksheet('TỔNG ĐIỂM');
  const quoted="'"+source.name.replace(/'/g,"''")+"'";
  const range=c=>quoted+'!$'+c+'$'+Math.min(...rows)+':$'+c+'$'+Math.max(...rows);
  for(const [i,summary] of monthlySummaries.entries()){
   const r=i+6;
   const worker=payload.processes.EP.reports.find(x=>Number(x.worker_id)===Number(summary.worker_id));
   assert.ok(worker?.worker_code);
   score.getCell('B'+r).value=String(worker.worker_code);
   for(const [target,col] of [['D','H'],['E','K'],['F','L'],['R','P'],['S','AG']]){
    score.getCell(target+r).value={formula:'SUMIF('+range('C')+',B'+r+','+range(col)+')'};
   }
   score.getCell('G'+r).value={formula:'F'+r+'/E'+r};
   score.getCell('H'+r).value={formula:'IF(G'+r+'>=101%,30,IF(G'+r+'>95%,25,IF(G'+r+'>90%,20,IF(G'+r+'>85%,15,IF(G'+r+'>=80%,10,0)))))'};
   score.getCell('T'+r).value={formula:'F'+r+'-R'+r};
   score.getCell('U'+r).value={formula:'S'+r+'-D'+r};
  }
  // Strip cached results from actual production row formulas as well as score
  // formulas; only the external calculation engine can produce these results.
  for(const r of rows)for(const c of ['K','M','O']){
   const cell=source.getCell(c+r);
   assert.equal(typeof cell.formula,'string');
   cell.value={formula:cell.formula};
  }
  wb.calcProperties.fullCalcOnLoad=true;
  const input=path.join(dir,'EP.xlsx'),out=path.join(dir,'recalculated');fs.mkdirSync(out);
  await wb.xlsx.writeFile(input);
  const uncached=new ExcelJS.Workbook();await uncached.xlsx.readFile(input);
  assert.equal(uncached.getWorksheet('TỔNG ĐIỂM').getCell('H6').result,undefined);
  const version=execFileSync('libreoffice',['--version'],{encoding:'utf8'}).trim();
  execFileSync('libreoffice',['-env:UserInstallation='+pathToFileURL(path.join(dir,'profile')).href,'--headless','--convert-to','xlsx','--outdir',out,input],{stdio:'pipe'});
  const result=new ExcelJS.Workbook();await result.xlsx.readFile(path.join(out,'EP.xlsx'));
  const data=result.getWorksheet(source.name),scores=result.getWorksheet('TỔNG ĐIỂM'),metadata=result.getWorksheet('_KTC_SYNC');
  assert.ok(data&&scores&&metadata);
  assert.equal(metadata.getCell('A1').value,baselineMeta);
  assert.equal(data.getColumn(idCol).hidden,true);
  assert.deepEqual(rows.map(r=>[r,...[idCol,3,8,12,16,33].map(c=>data.getCell(r,c).value)]),immutable);
  const near=(actual,expected,label)=>{assert.equal(typeof actual,'number',label);assert.ok(Math.abs(actual-expected)<1e-8,label+': '+actual+' != '+expected);};
  for(const r of rows){
   const record=payload.processes.EP.reports.find(x=>Number(x.id)===Number(data.getCell(r,idCol).value));
   near(data.getCell('K'+r).result,Number(record.standard_output)*Number(record.actual_time),'recalculated historical plan');
   near(data.getCell('M'+r).result,Number(record.actual_output)/(Number(record.standard_output)*Number(record.actual_time)),'recalculated row completion');
   near(data.getCell('O'+r).result,Number(record.actual_output)/Number(record.actual_time),'recalculated hourly output');
  }
  for(const [i,m] of monthlySummaries.entries()){
   const r=i+6;
   for(const [c,v] of Object.entries({D:m.actual_time,E:m.planned_output,F:m.actual_output,G:m.percent/100,H:m.score,R:m.tt_ng,S:m.total_time,T:m.tt_ok,U:m.deduction_time})){
    near(scores.getCell(c+r).result,v,'monthly '+c+r);
   }
  }
  for(const sheet of [data,scores])sheet.eachRow(row=>row.eachCell(cell=>{
   assert.notEqual(cell.type,ExcelJS.ValueType.Error,'formula error '+sheet.name+'!'+cell.address);
   assert.ok(!(cell.result&&typeof cell.result==='object'&&cell.result.error),'cached formula error '+sheet.name+'!'+cell.address);
  }));
  console.log('EP actual monthly formula recalculation PASS using '+version+' (test-only owner score sheet; not Microsoft Excel 2016)');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});


test('XLBV actual approved workbook keeps saved output and unresolved target blank',async()=>{
 const report={id:9109,process_code:'XLBV',operation_mode:'MANUAL',status:'approved',work_date:'2026-12-01',updated_at:'2026-12-02 10:00:00',worker_code:'SYNTH-XLBV',full_name:'Synthetic',product_name:'P1',shift:'A',total_time:2.5,actual_time:2,deduction_time:.5,standard_output:80,training_percent_snapshot:50,tt_ok:90,tt_ng:3,actual_output:93,defects:[{defect_type_id:1,defect_code:'XLBV01',quantity:3}],deductions:[{deduction_type_id:1,hours:.5}],dataSource:'production_reports',isApprovedDatabaseRecord:true};
 const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'XLBV',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{XLBV:{reports:[report]}}}});
 const book=new ExcelJS.Workbook();await book.xlsx.load(built.buffer);
 const form=WORKBOOK1_FORMS.XLBV,sheet=book.getWorksheet(form.sheet),sync=book.getWorksheet('_KTC_SYNC');
 const meta=JSON.parse(sync.getCell('A1').value),id=meta.columns.find(c=>c.key==='id').index;let row;sheet.eachRow(r=>{if(Number(r.getCell(id).value)===report.id)row=r;});assert.ok(row);
 for(const [key,value] of Object.entries({ok:90,ng:3,output:93,actualTime:2,deductionTime:.5,expectedOutput:null,achievement:null,training:null})){
  const col=Object.entries(form.fields).find(([,v])=>v===key)?.[0];assert.ok(col,key);assert.equal(row.getCell(col).value,value,key);
 }
 assert.equal(sync.state,'veryHidden');assert.equal(sync.getCell('A3').value,report.id);
});

test('XLBV v1 workbook preserves native target and achievement formulas independently of legacy',async()=>{
 const report={id:9110,process_code:'XLBV',operation_mode:'MANUAL',status:'approved',work_date:'2026-12-01',worker_code:'SYNTH',full_name:'Synthetic',product_name:'P1',shift:'A',total_time:5.5,actual_time:5,deduction_time:.5,standard_output:100,training_percent_snapshot:50,tt_ok:185,tt_ng:5,actual_output:190,extra_data:{xlbv_mapping_v1:{version:'xlbv-v1',classification:'DIRECT',workerHours:5,eligibleHours:4,trainingFactor:.5,hourlyRate:100,output:190,ok:185,ng:5,maxReportHours:12}},dataSource:'production_reports',isApprovedDatabaseRecord:true};
 const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'XLBV',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{XLBV:{reports:[report]}}}});
 const book=new ExcelJS.Workbook();await book.xlsx.load(built.buffer);const row=book.getWorksheet('XLBV').getRow(WORKBOOK1_FORMS.XLBV.first);
 assert.equal(row.getCell('J').value,.5);assert.equal(row.getCell('M').value,5);assert.match(row.getCell('P').formula,/_KTC_XLBV_INPUTS/);assert.equal(book.getWorksheet('_KTC_XLBV_INPUTS').getCell('B'+row.number).value,4);assert.equal(book.getWorksheet('_KTC_XLBV_INPUTS').getCell('C'+row.number).value,100);assert.equal(row.getCell('P').result,200);assert.match(row.getCell('R').formula,/Q\d+\/P\d+/);assert.equal(row.getCell('R').result,.95);
 assert.deepEqual(book.worksheets.filter(s=>!s.name.startsWith('_KTC_')).map(s=>s.name),['XLBV','TỔNG ĐIỂM']);
 assert.equal(book.getWorksheet('TỔNG ĐIỂM').state,'visible');
});

test('Task13 actual XLSX physical event metadata preserves authoritative deduction and NULL/0', async()=>{
 const event={id:13001,process_id:1,machine_id:5,machine_code:'5',product_code:'SYNTH-GC',work_date:'2026-12-01',shift:'A',status:'approved',machine_time_hours:8,physical_deduction_hours:'0.5000',physical_ok_quantity:90,physical_ng_quantity:10,physical_counted_output:100,physical_total_output:100,maximum_output:800,standard_output:100};
 const reports=[1,2].map((cut,i)=>({id:13100+i,process_code:'GC',operation_mode:'MACHINE',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,work_date:event.work_date,worker_code:'SYNTH-'+i,full_name:'Synthetic worker',shift:'A',machine_no:'5',product_name:event.product_code,total_time:4,actual_time:4-cut,deduction_time:cut,standard_output:100,training_percent_snapshot:100,actual_output:100,tt_ok:90,tt_ng:10,deductions:[{hours:cut}],defects:[],machineLines:[{id:13200+i,machine_event_id:event.id,machine_id:5,machine_code:'5',product_code:event.product_code,machine_time_hours:4,deduction_time_hours:cut,deductions_json:JSON.stringify([{deduction_code:'WORKER',hours:cut}]),standard_output:100,maximum_output:400,counted_output:100,ok_quantity:90,ng_quantity:10}]}));
 const build=async events=>{
   const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'GC',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{GC:{reports,physicalMachineEvents:events}}}});
   const wb=new ExcelJS.Workbook();await wb.xlsx.load(built.buffer);
   const meta=wb.getWorksheet('_KTC_MACHINE_EVENTS');assert.ok(meta);assert.equal(meta.state,'veryHidden');
   return meta;
 };
 const meta=await build([event,{...event}]);
 assert.equal(meta.rowCount,2,'one physical event despite duplicate payload and two worker credits');
 assert.deepEqual([meta.getCell('A2').value,meta.getCell('K2').value,meta.getCell('O2').value,meta.getCell('P2').value,meta.getCell('Q2').value],[13001,8,.5,null,'TOTAL_ONLY_NO_BREAKDOWN']);
 const other=await build([{...event,physical_deduction_hours:null},{...event,id:13002,physical_deduction_hours:0},{...event,id:13003,physical_deduction_hours:undefined}]);
 assert.equal(other.rowCount,4);
 assert.deepEqual([2,3,4].map(row=>[other.getCell('O'+row).value,other.getCell('Q'+row).value]),[[null,'PHYSICAL_DEDUCTION_UNKNOWN'],[0,'NO_DEDUCTION_RECORDED'],[null,'PHYSICAL_DEDUCTION_UNKNOWN']]);
 console.log('TASK13_PHYSICAL_EVENT_XLSX_ROUNDTRIP_PASS');
});
