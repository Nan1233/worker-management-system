'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const ExcelJS=require('exceljs');
const {compactWorksheetLayout}=require('../electron/compactWorksheetLayout.cjs');

test('compact layout round-trip: shrinks excess, wraps long text, protects numbers and hidden metadata',async()=>{
  const wb=new ExcelJS.Workbook();
  const s=wb.addWorksheet('MÀI',{views:[{state:'frozen',xSplit:2,ySplit:2,showGridLines:false}]});
  s.mergeCells('A1:D1');s.getCell('A1').value='BÁO CÁO THÁNG 12';
  s.getRow(2).values=['STT','Họ và tên nhân viên','Tổng thời gian','Kết quả sản xuất','ID'];
  s.getRow(3).values=[1,'Nguyễn Thị Mai có tên rất dài để kiểm tra khả năng xuống dòng',12.25,{formula:'1000000000+1',result:1000000001},42];
  s.getCell('C3').numFmt='#,##0.00';s.getCell('D3').numFmt='#,##0';
  s.getCell('B3').font={name:'Times New Roman',size:12,bold:true};
  s.getCell('B3').fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFF00FF'}};
  s.getCell('E3').font={size:12};s.getColumn(5).hidden=true;s.getColumn(5).width=9;
  for(let c=1;c<5;c++)s.getColumn(c).width=55;
  const original=s.getCell('D3').value;
  compactWorksheetLayout(s,{headerRows:[2],dataRows:[3],lastColumn:5,fields:{1:'stt',2:'workerName',3:'workingTime'},timeColumns:[3]});
  const reopen=new ExcelJS.Workbook();await reopen.xlsx.load(await wb.xlsx.writeBuffer());const out=reopen.getWorksheet('MÀI');
  assert.ok(out.getColumn(1).width<10);
  assert.ok(out.getColumn(2).width>=20&&out.getColumn(2).width<=28);
  assert.ok(out.getColumn(3).width>=10&&out.getColumn(3).width<30);
  assert.ok(out.getColumn(4).width>=17&&out.getColumn(4).width<55);
  assert.equal(out.getCell('B3').font.name,'Times New Roman');
  assert.equal(out.getCell('B3').font.size,10);
  assert.equal(out.getCell('B3').font.bold,true);
  assert.equal(out.getCell('B3').fill.fgColor.argb,'FFFF00FF');
  assert.equal(out.getCell('B3').alignment.wrapText,true);
  assert.equal(out.getCell('C3').value,12.25);
  assert.equal(out.getCell('C3').numFmt,'#,##0.00');
  assert.deepEqual(out.getCell('D3').value,original);
  assert.equal(Boolean(out.getCell('D3').alignment?.shrinkToFit),false);
  assert.ok(out.getRow(3).height>17);
  assert.equal(out.getColumn(5).hidden,true);
  assert.equal(out.getColumn(5).width,9);
  assert.equal(out.getCell('E3').font.size,12);
  assert.equal(out.getCell('A1').value,'BÁO CÁO THÁNG 12');
  assert.equal(out.views[0].state,'frozen');assert.equal(out.views[0].xSplit,2);assert.equal(out.views[0].zoomScale,85);
});

test('active V6 exporter: all ten process files keep identity and readable cells',async()=>{
  const {buildWorkerSplit,PROCESS_CODES}=require('../electron/excelExportContractPatch.v6.cjs');
  const processes={};
  PROCESS_CODES.forEach((code,i)=>{
    processes[code]={reports:[{
      id:900+i,work_date:'2026-12-10',created_at:'2026-12-10T10:00:00',
      worker_code:'2849',full_name:'Nguyễn Thị Mai',shift:'A',machine_no:'TEST-01',product_code:'P01',
      status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,
      calculationSnapshot:{trainingFactor:1,standard:500,workingTime:12,actualTime:10,deductionTime:2,ok:99,allNg:1,countedNg:1,enteredOutput:100,adjustedOutput:100,outputPerHour:10,achievement:0.2,ngRate:0.01},
      defects:[],deductions:[]
    }]};
  });
  const set=await buildWorkerSplit({date:'2026-12-01',payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes,selectedProcessCodes:PROCESS_CODES,partialProcessData:true}});
  assert.equal(set.processes.length,10);
  for(const file of set.processes){
    const wb=new ExcelJS.Workbook();await wb.xlsx.load(file.buffer);
    const sheet=wb.worksheets.find(s=>s.state==='visible'&&!s.name.startsWith('_KTC_'));
    assert.ok(sheet,file.processCode);
    const names=[];
    sheet.eachRow(row=>row.eachCell(cell=>{if(cell.value==='Nguyễn Thị Mai')names.push(cell);}));
    assert.ok(names.length,file.processCode+' name retained');
    for(const cell of names)assert.equal(cell.font.size,10,file.processCode+' readable font');
    assert.equal(sheet.views[0]?.zoomScale,85,file.processCode+' compact view');
  }
});
