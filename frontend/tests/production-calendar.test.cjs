const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),Module=require('node:module');
const file=path.join(__dirname,'../src/utils/productionCalendar.ts');
const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,file);
const {productionToday,productionMonthRange}=m.exports;
test('Vietnam midnight and month rollover are independent of browser calendar',()=>{
 const before=new Date('2026-11-30T16:59:59Z'),after=new Date('2026-11-30T17:00:00Z');
 assert.equal(productionToday(before),'2026-11-30');
 assert.equal(productionToday(after),'2026-12-01');
 assert.deepEqual(productionMonthRange(12,2026,after),{from:'2026-12-01',to:'2026-12-01'});
 assert.deepEqual(productionMonthRange(11,2026,after),{from:'2026-11-01',to:'2026-11-30'});
});
test('leap month and UTC midnight retain the Vietnam date',()=>{
 assert.deepEqual(productionMonthRange(2,2024,new Date('2024-03-01T00:00:00Z')),{from:'2024-02-01',to:'2024-02-29'});
 assert.equal(productionToday(new Date('2026-12-01T00:00:00Z')),'2026-12-01');
});

test('future months never produce reversed API date ranges',()=>{
 const now=new Date('2026-12-13T18:00:00Z');
 assert.deepEqual(productionMonthRange(1,2027,now),{from:'2027-01-01',to:'2027-01-31'});
 assert.deepEqual(productionMonthRange(12,2026,now),{from:'2026-12-01',to:'2026-12-14'});
});
