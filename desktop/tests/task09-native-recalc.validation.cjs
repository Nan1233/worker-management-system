'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
const ExcelJS=require('exceljs');
const {buildProcessWorkbookLocal}=require('../electron/monthlyWorkbookLocal.cjs');
const {addXlbvSnapshotSheets}=require('../../shared/xlbvWorkbookSheets.cjs');
const {summarizeSaved}=require('../../shared/xlbvSavedSummary.cjs');
const make=(id,output,classification='DIRECT',factor=1,eligible=1)=>({id,worker_id:id,worker_code:'SYNTH-'+id,full_name:'Synthetic',process_code:'XLBV',operation_mode:'MANUAL',status:'approved',work_date:'2026-12-01',updated_at:'2026-12-02 10:00:00',product_name:'P1',shift:'A',total_time:2,actual_time:1,deduction_time:1,standard_output:100,training_percent_snapshot:factor*100,tt_ok:output,tt_ng:0,actual_output:output,extra_data:{xlbv_mapping_v1:{version:'xlbv-v1',classification,workerHours:1,eligibleHours:classification==='DIRECT'?eligible:0,trainingFactor:factor,hourlyRate:100,output,ok:output,ng:0,maxReportHours:12,description:'Synthetic'}},dataSource:'production_reports',isApprovedDatabaseRecord:true});
const read=async b=>{const w=new ExcelJS.Workbook();await w.xlsx.load(b);return w;};
async function recalc(w,dir,name){
 const input=path.join(dir,name+'.xlsx'),out=path.join(dir,name+'-out');fs.mkdirSync(out);
 for(const s of w.worksheets)s.eachRow(r=>r.eachCell(c=>{if(c.formula&&c.value?.formula)c.value={formula:c.formula};}));
 await w.xlsx.writeFile(input);
 execFileSync('libreoffice',['-env:UserInstallation='+pathToFileURL(path.join(dir,'profile-'+name)).href,'--headless','--convert-to','xlsx','--outdir',out,input],{stdio:'pipe',timeout:90000});
 return read(fs.readFileSync(path.join(out,name+'.xlsx')));
}
const value=c=>c.formula?c.result:c.value;
const blank=v=>v===null||v===undefined||v==='';
test('native H4 boundaries, classifications, zero and legacy; independent recalculation and mutation',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xlbv-native-'));
 try{
 const outputs=[79,80,85,86,90,91,95,96,100,101,102];
 const reports=outputs.map((p,i)=>make(i+1,p));
 reports.push({...make(30,999,'OUTSIDE'),worker_id:1},{...make(31,999,'INDIRECT'),worker_id:1},make(40,0,'DIRECT',0),{...make(41,50),extra_data:{}});
 const w=new ExcelJS.Workbook();addXlbvSnapshotSheets(w,reports,'2026-12');
 const sheet=w.getWorksheet('TỔNG ĐIỂM');for(let i=0;i<outputs.length;i++)for(const col of ['E','F','G','H'])assert.ok(sheet.getCell(col+(4+i)).formula);
 if(process.env.KTC_XLBV_KIT_DIR){await w.xlsx.writeFile(path.join(process.env.KTC_XLBV_KIT_DIR,'XLBV-boundaries.xlsx'));}
 const a=await recalc(w,dir,'shared');const sum=a.getWorksheet('TỔNG ĐIỂM');
 for(let i=0;i<outputs.length;i++){const expected=summarizeSaved(reports.filter(r=>r.worker_id===i+1));assert.equal(value(sum.getCell('H'+(4+i))),expected.H4);assert.equal(value(sum.getCell('E'+(4+i))),expected.E4);}
 assert.ok(blank(value(sum.getCell('H15'))));assert.ok(blank(value(sum.getCell('H16'))));
 w.getWorksheet('tt').getCell('P2').value=101;
 const changed=await recalc(w,dir,'changed');assert.equal(value(changed.getWorksheet('TỔNG ĐIỂM').getCell('H4')),30);
 for(const legacyLayout of [false,true]){
 const report=make(100,95,'DIRECT',.5,1);
 const built=await buildProcessWorkbookLocal({date:'2026-12-01',processCode:'XLBV',xlbvOriginalLayout:legacyLayout,payload:{yearMonth:'2026-12',dataSource:'tidb.production_reports.approved',processes:{XLBV:{reports:[report]}}}});
 const book=await read(built.buffer),data=book.getWorksheet('XLBV'),plan=legacyLayout?'O':'P',ratio=legacyLayout?'Q':'R';
 const meta=JSON.parse(book.getWorksheet('_KTC_SYNC').getCell('A1').value),idCol=meta.columns.find(c=>c.key==='id').index;
 let row;data.eachRow(r=>{if(Number(r.getCell(idCol).value)===report.id)row=r.number;});assert.ok(row,'managed report identity '+legacyLayout);
 console.log('XLBV_LAYOUT',legacyLayout,row,plan,data.getCell(plan+row).value);
 assert.ok(data.getCell(plan+row).formula);assert.ok(data.getCell(ratio+row).formula);
 if(process.env.KTC_XLBV_KIT_DIR){const dest=process.env.KTC_XLBV_KIT_DIR;fs.mkdirSync(dest,{recursive:true});await book.xlsx.writeFile(path.join(dest,legacyLayout?'XLBV-original.xlsx':'XLBV-workbook1.xlsx'));const manifest=path.join(dest,'expected.json');const list=fs.existsSync(manifest)?JSON.parse(fs.readFileSync(manifest,'utf8')):[];list.push({file:legacyLayout?'XLBV-original.xlsx':'XLBV-workbook1.xlsx',row,plan,ratio,training:legacyLayout?'I':'J',hours:legacyLayout?'K':'M',eligibleSheet:legacyLayout?'XLBV':'_KTC_XLBV_INPUTS',eligible:legacyLayout?'L':'B'});fs.writeFileSync(manifest,JSON.stringify(list,null,2));}
 const actual=await recalc(book,dir,'desktop-'+legacyLayout);assert.equal(value(actual.getWorksheet('XLBV').getCell(plan+row)),50);assert.equal(value(actual.getWorksheet('TỔNG ĐIỂM').getCell('H4')),30);
 assert.equal(book.getWorksheet('TỔNG ĐIỂM').state,'visible');
 for(const [cell,expected] of Object.entries({D4:1,E4:50,F4:95,G4:1.9,H4:30})){assert.ok(book.getWorksheet('TỔNG ĐIỂM').getCell(cell).formula);assert.equal(value(actual.getWorksheet('TỔNG ĐIỂM').getCell(cell)),expected);}
 if(legacyLayout){assert.equal(data.getCell('I'+row).value,.5);assert.equal(data.getCell('K'+row).value,1);assert.equal(data.getCell('L'+row).value,1);assert.equal(data.getColumn('I').hidden,false);data.getCell('L'+row).value=.5;}else book.getWorksheet('_KTC_XLBV_INPUTS').getCell('B'+row).value=.5;
 const second=await recalc(book,dir,'desktop-mutated-'+legacyLayout);assert.equal(value(second.getWorksheet('XLBV').getCell(plan+row)),25);assert.equal(value(second.getWorksheet('TỔNG ĐIỂM').getCell('E4')),25);
 }
 console.log('XLBV_NATIVE_RECALCULATION_PASS');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
