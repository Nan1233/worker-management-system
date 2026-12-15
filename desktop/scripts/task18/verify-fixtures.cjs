'use strict';
// Independent offline contract check; formula caches are not Office calculation evidence.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ExcelJS=require('exceljs');
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const contracts=[
 ['GC',1,'Gia công','AC','AF','AG','AB','AD',190,0,200,.95],
 ['MAI',2,'Mài','AI','AM','AN','AH','AJ',190,0,200,.95],
 ['DO',3,'Đo','AE','AI','AJ','AD','AF',190,0,200,.95],
 ['K1',4,'KIỂM 1','P','T','U','O','Q',190,0,200,.95],
 ['K2',5,'KIỂM 2','Z','AD','AE','Y','AA',190,0,200,.95],
 ['CAN',8,'Cán','K',null,'O','J','L',12.5,.15,200,.0625],
 ['EP',7,'Ép','L',null,'P','K','M',190,0,200,.95],
 ['XLBV',6,'XLBV','Q','K','U','P','R',40,0,0,null],
 ['SX3',9,'SẢN XUẤT 3','P','S','T','N','Q',40,0,200,.2]
];
function equalValue(actual,expected,label){
 if(expected===null)assert.ok(actual==null||actual==='',label+' expected blank, not zero');
 else {assert.equal(typeof actual,'number',label+' numeric type');assert.ok(Math.abs(actual-expected)<1e-8,label+' actual='+actual+' expected='+expected);}
}
async function main(){
 assert.ok(process.argv[2],'fixture directory required');
 const root=path.resolve(process.argv[2]),manifestPath=path.join(root,'manifest.json'),manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
 assert.equal(manifest.schema,1);assert.equal(manifest.synthetic,true);assert.equal(manifest.date,'2026-12-14');
 assert.deepEqual(manifest.cases.map(c=>c.code).sort(),contracts.map(c=>c[0]).sort());
 assert.deepEqual(fs.readdirSync(root).sort(),['manifest.json',...contracts.map(c=>c[0]+'.xlsx')].sort());
 for(const [code,pid,sheetName,output,ok,ng,plan,ratio,qty,bad,target,achievement] of contracts){
  const c=manifest.cases.find(x=>x.code===code),file=path.join(root,code+'.xlsx'),id=18000+pid;
  assert.equal(c.file,code+'.xlsx');assert.equal(c.sheet,sheetName);assert.equal(c.id,id);assert.equal(sha(file),c.sha256);
  assert.ok(fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink());
  const book=new ExcelJS.Workbook();await book.xlsx.readFile(file);
  const sheet=book.getWorksheet(sheetName),meta=book.getWorksheet('_KTC_SYNC');assert.ok(sheet&&meta,code+' sheet');
  assert.equal(meta.state,'veryHidden');assert.equal(meta.getCell('A1').value,c.syncA1);assert.equal(meta.getCell('A3').value,id);
  const cfg=JSON.parse(meta.getCell('A1').value);assert.equal(cfg.sheetName,sheetName);
  const idCol=cfg.columns.find(x=>x.key==='id').index;assert.equal(c.idCol,idCol);
  const rows=[];sheet.eachRow(row=>{if(row.getCell(idCol).value===id)rows.push(row.number);});assert.equal(rows.length,1);assert.equal(rows[0],c.row);
  const row=rows[0],checks={[output+row]:qty,[ng+row]:bad,[plan+row]:target,[ratio+row]:achievement};if(ok)checks[ok+row]=qty-bad;
  assert.deepEqual(c.checks.map(x=>x.address).sort(),Object.keys(checks).sort());
  for(const item of c.checks){
   const label=code+'!'+item.address,expected=checks[item.address],cell=sheet.getCell(item.address);
   equalValue(item.value,expected,label+' contract');
   assert.equal(item.formula,item.address===ratio+row,label+' formula requirement');
   if(item.formula)assert.ok(cell.formula,label+' formula missing');
   // Formula result is cache only, never a substitute for native recalculation.
   equalValue(cell.formula?cell.result:cell.value,expected,label+' stored value/cache');
  }
  if(code==='SX3')assert.equal(c.score,null);
  for(const ws of book.worksheets)ws.eachRow(r=>r.eachCell(cell=>assert.notEqual(cell.type,ExcelJS.ValueType.Error,code+' cached error')));
  assert.equal(sha(file),c.sha256);
  console.log('TASK18_FIXTURE_CONTRACT_PASS '+JSON.stringify({code,file:c.file,id,row,sha256:c.sha256,checks:c.checks,scope:'stored values/formulas/cache only'}));
 }
 console.log('TASK18_FIXTURE_MANIFEST_SHA256 '+sha(manifestPath));
}
main().catch(e=>{console.error(e);process.exitCode=1});
