'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ExcelJS=require('exceljs'),crypto=require('node:crypto');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
async function run(){
 const [src,dst]=process.argv.slice(2);const manifest=JSON.parse(fs.readFileSync(path.join(src,'manifest.json')));const failures=[];
 for(const c of manifest.cases){try{
  const input=path.join(src,c.file),output=path.join(dst,c.file);assert.equal(hash(input),c.sha256);
  const a=new ExcelJS.Workbook(),b=new ExcelJS.Workbook();await a.xlsx.readFile(input);await b.xlsx.readFile(output);
  const before=a.getWorksheet(c.sheet),after=b.getWorksheet(c.sheet),meta=b.getWorksheet('_KTC_SYNC');assert.ok(before&&after&&meta);assert.equal(meta.state,'veryHidden');assert.equal(meta.getCell('A1').value,c.syncA1);assert.equal(meta.getCell('A3').value,c.id);assert.equal(after.getCell(c.row,c.idCol).value,c.id);
  assert.deepEqual([...before.model.merges].sort(),[...after.model.merges].sort());
  for(const x of c.checks){const cell=after.getCell(x.address),value=cell.formula?cell.result:cell.value;if(x.formula)assert.ok(cell.formula);if(x.value===null)assert.ok(value==null||value==='');else{assert.equal(typeof value,'number');assert.ok(Math.abs(value-x.value)<1e-8,c.code+' '+x.address+' actual '+value+' expected '+x.value);}assert.equal(cell.numFmt,before.getCell(x.address).numFmt);assert.equal(Boolean(cell.font?.bold),Boolean(before.getCell(x.address).font?.bold));}
  for(const ws of b.worksheets)ws.eachRow(row=>row.eachCell(cell=>{assert.notEqual(cell.type,ExcelJS.ValueType.Error);assert.notEqual(cell.result?.error!==undefined,true);}));
  console.log('CROSS_ENGINE_CASE_PASS '+JSON.stringify({code:c.code,input:hash(input),output:hash(output)}));
 }catch(e){failures.push(c.code);console.error('CROSS_ENGINE_CASE_FAIL '+c.code,e.message);}}
 assert.deepEqual(failures,[]);console.log('CROSS_ENGINE_COMPATIBILITY_PASS 9/9; workbook semantics only, not business scoring or Native Office');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
