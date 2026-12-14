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

test('backend Workbook1 export matches monthly API direct score and preserves legacy null',async()=>{
 const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
 const {buildSixProcessWorkbook}=require('../services/sixProcessWorkbookExportService');
 const {buildCommonProcessMonthlySummaries}=require('../services/maiDoMonthlySummary');
 const base={id:1,worker_id:1,worker_code:'123',process_code:'XLBV',status:'approved',work_date:'2026-12-01',actual_time:5,total_time:6,standard_output:100,training_percent_snapshot:50,actual_output:190,tt_ok:185,tt_ng:5};
 const mapping={version:'xlbv-v1',classification:'DIRECT',workerHours:5,eligibleHours:4,trainingFactor:.5,hourlyRate:100,output:190,ok:185,ng:5,maxReportHours:12};
 const rows=[{...base,extra_data:{xlbv_mapping_v1:mapping}},{...base,id:2,extra_data:{xlbv_mapping_v1:{...mapping,classification:'OUTSIDE',eligibleHours:0,description:'outside'}}},{...base,id:3,worker_id:2,worker_code:'456',actual_output:null,tt_ng:null}];
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'xlbv-export-'));
 try{const result=await buildSixProcessWorkbook(rows,'2026-12',{exportRoot:root});const w=new ExcelJS.Workbook();await w.xlsx.readFile(result.archivePath);
 const [api]=buildCommonProcessMonthlySummaries(rows);assert.deepEqual([api.actual_output,api.planned_output,api.percent,api.score],[380,200,95,20]);const sum=w.getWorksheet('TỔNG ĐIỂM');assert.deepEqual(['E4','F4','G4','H4'].map(c=>sum.getCell(c).result),[200,190,.95,20]);assert.deepEqual(['E4','G4','H4'].map(c=>sum.getCell(c).result),[api.planned_output,api.percent/100,api.score]);
 const sh=w.getWorksheet('XLBV');assert.equal(sh.getCell('P3').value,200);assert.equal(sh.getCell('P4').value,null);assert.equal(sh.getCell('Q5').value,null);assert.equal(sh.getCell('U5').value,null);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
