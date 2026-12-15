'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),ExcelJS=require('exceljs');
const {readExcelChanges}=require('../electron/excelDbSync.cjs');
const {EXCEL_SYNC_CONTRACT_VERSION}=require('../../shared/excelSyncContract.cjs');
const codes=['GC','MAI','DO','K1','K2','XLBV','SX3','CAN','EP'];
// Minimal serialized managed workbook: isolate the actual importer contract
// from production template formulas, using independent literal baselines.
for(const code of codes)test(code+' numeric XLSX roundtrip',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ktc-numeric-'));
 try{
 const file=path.join(dir,'fixture.xlsx');
 const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Data'),sync=book.addWorksheet('_KTC_SYNC');
 const keys=['stt','workerCode','workDate','shift','product','actualTime','ok','training','deduction:1','defect:2','id'];
 const columns=keys.map((key,i)=>({key,index:i+1,header:key,...(i===8?{typeId:1}:i===9?{typeId:2}:{})}));
 // Generic managed sheets scan from row 6; keep STT and persisted ID distinct.
 sheet.getRow(6).values=keys;sheet.getRow(7).values=[1,'W1','2026-12-01','A','P1',null,null,null,null,null,91];
 sync.getCell('A1').value=JSON.stringify({version:EXCEL_SYNC_CONTRACT_VERSION,processCode:code,sheetName:'Data',yearMonth:'2026-12',columns});
 sync.addRow(['report_id','expected_updated_at','operation_mode','original_json']);
 const original={worker_code:'W1',work_date:'2026-12-01',shift:'A',product_name:'P1',operation_type:null,operation_mode:'MANUAL',machine_no:null,actual_time:null,tt_ok:null,training_percent:null,note:'',deductions:[],defects:[]};
 sync.addRow([91,'2026-12-02T00:00:00Z','MANUAL',JSON.stringify(original)]);
 const read=async()=>{await book.xlsx.writeFile(file);return readExcelChanges(file,{readOnly:true});};
 const untouched=await read();assert.equal(untouched.managed,true);assert.deepEqual(untouched.changes,[]);
 sheet.getCell('F7').value=0;sheet.getCell('G7').value=0;sheet.getCell('H7').value=0;
 let changes=(await read()).changes;assert.equal(changes.length,1);assert.equal(changes[0].id,91);assert.deepEqual(changes[0].patch,{training_percent:0,actual_time:0,tt_ok:0});
 sheet.getCell('F7').value=2.5;sheet.getCell('G7').value=code==='CAN'?12.35:12;sheet.getCell('H7').value=.5;sheet.getCell('I7').value=.25;sheet.getCell('J7').value=code==='CAN'?.15:1;
 changes=(await read()).changes;assert.deepEqual(changes[0].patch,{training_percent:50,actual_time:2.5,tt_ok:code==='CAN'?12.35:12,deductions:[{deduction_type_id:1,hours:.25}],defects:[{defect_type_id:2,quantity:code==='CAN'?.15:1}]});
 sheet.getCell('G7').value=code==='CAN'?12.345:12.5;await assert.rejects(read());
 sheet.getCell('G7').value=12;sheet.getCell('F7').value=-1;await assert.rejects(read());
 sheet.getCell('F7').value='invalid';await assert.rejects(read());
 sheet.getCell('F7').value=null;sheet.getCell('G7').value=null;sheet.getCell('H7').value=null;sheet.getCell('I7').value=null;sheet.getCell('J7').value=null;
 sync.getCell('D3').value=JSON.stringify({...original,actual_time:0,tt_ok:0,training_percent:0});await assert.rejects(read(),/Thiếu giá trị số bắt buộc/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
