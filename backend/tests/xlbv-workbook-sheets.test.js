const test=require('node:test'),assert=require('node:assert/strict'),ExcelJS=require('exceljs');
const {addXlbvSnapshotSheets}=require('../../shared/xlbvWorkbookSheets.cjs');
test('XLBV snapshot sheets retain I/K/L/O/P/Q and employee H4',async()=>{
 const base={id:1,worker_id:1,worker_code:'123',work_date:'2026-12-01',actual_time:5,standard_output:100,training_percent_snapshot:50,actual_output:190,tt_ok:185,tt_ng:5};
 const mapping={version:'xlbv-v1',classification:'DIRECT',workerHours:5,eligibleHours:4,trainingFactor:.5,hourlyRate:100,output:190,ok:185,ng:5,maxReportHours:12};
 const w=new ExcelJS.Workbook();addXlbvSnapshotSheets(w,[{...base,extra_data:{xlbv_mapping_v1:mapping}},{...base,id:2,extra_data:{xlbv_mapping_v1:{...mapping,classification:'OUTSIDE',eligibleHours:0,description:'outside'}}}], '2026-12');
 const read=new ExcelJS.Workbook();await read.xlsx.load(await w.xlsx.writeBuffer());
 const sh=read.getWorksheet('tt');for(const [cell,v] of Object.entries({I2:.5,L2:5,M2:4,O2:200,P2:190,Q2:.95}))assert.equal(sh.getCell(cell).formula?sh.getCell(cell).result:sh.getCell(cell).value,v);
 assert.equal(read.getWorksheet('BÊN NGOÀI').getCell('O2').value,null);
 assert.equal(read.getWorksheet('TỔNG ĐIỂM').getCell('H4').result,20);
 for(const cell of ['O2','Q2'])assert.ok(sh.getCell(cell).formula);
 for(const cell of ['E4','F4','G4','H4'])assert.ok(read.getWorksheet('TỔNG ĐIỂM').getCell(cell).formula);
});
