'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ExcelJS=require('exceljs'),crypto=require('node:crypto');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
async function run(){
 const [src,dst]=process.argv.slice(2);const manifest=JSON.parse(fs.readFileSync(path.join(src,'manifest.json')));const results=[];
 for(const c of manifest.cases){
  const checks=[];const check=(name,fn)=>{try{fn();checks.push({name,status:'PASS'});}catch(e){checks.push({name,status:'FAIL',detail:e.message});}};
  const input=path.join(src,c.file),output=path.join(dst,c.file);
  try{
   check('input_identity',()=>assert.equal(hash(input),c.sha256));
   const a=new ExcelJS.Workbook(),b=new ExcelJS.Workbook();await a.xlsx.readFile(input);await b.xlsx.readFile(output);
   const before=a.getWorksheet(c.sheet),after=b.getWorksheet(c.sheet),meta=b.getWorksheet('_KTC_SYNC'),original=a.getWorksheet('_KTC_SYNC');
   check('sheet_identity',()=>assert.ok(before&&after&&meta&&original));
   check('metadata_visibility',()=>assert.equal(meta.state,'veryHidden'));
   check('metadata_content',()=>{assert.equal(meta.getCell('A1').value,c.syncA1);original.eachRow((row,n)=>row.eachCell((cell,col)=>assert.deepEqual(meta.getCell(n,col).value,cell.value)));});
   check('report_identity',()=>{assert.equal(meta.getCell('A3').value,c.id);assert.equal(after.getCell(c.row,c.idCol).value,c.id);});
   check('merged_ranges',()=>assert.deepEqual([...before.model.merges].sort(),[...after.model.merges].sort()));
   for(const x of c.checks){
    const cell=()=>after.getCell(x.address);
    if(x.formula)check('formula_presence:'+x.address,()=>assert.ok(cell().formula));
    check((x.formula?'formula_oracle:':'data:')+x.address,()=>{const v=cell().formula?cell().result:cell().value;if(x.value===null)assert.ok(v==null||v==='','expected blank, not zero');else{assert.equal(typeof v,'number');assert.ok(Math.abs(v-x.value)<1e-8,'actual '+v+' expected '+x.value);}});
    check('number_format:'+x.address,()=>assert.equal(cell().numFmt,before.getCell(x.address).numFmt));
    check('font_bold:'+x.address,()=>assert.equal(Boolean(cell().font?.bold),Boolean(before.getCell(x.address).font?.bold)));
   }
   check('formula_errors',()=>{const errors=[];for(const ws of b.worksheets)ws.eachRow(row=>row.eachCell(cell=>{if(cell.type===ExcelJS.ValueType.Error||cell.result?.error!==undefined)errors.push(ws.name+'!'+cell.address);}));assert.deepEqual(errors,[]);});
   results.push({code:c.code,input:hash(input),output:hash(output),checks});
  }catch(e){checks.push({name:'workbook_read_or_harness',status:'FAIL',detail:e.message});results.push({code:c.code,checks});}
 }
 for(const item of results)console.log('CROSS_ENGINE_CASE_RESULT '+JSON.stringify(item));
 const failed=results.filter(r=>r.checks.some(c=>c.status==='FAIL'));console.log('CROSS_ENGINE_STRICT_RESULT '+JSON.stringify({status:failed.length?'FAIL':'PASS',cases:results.length,passed:results.length-failed.length,failed:failed.map(r=>r.code),scope:'LibreOffice roundtrip; not Native Office or business scoring'}));
 assert.equal(failed.length,0,'strict compatibility failures; see individual component results');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
