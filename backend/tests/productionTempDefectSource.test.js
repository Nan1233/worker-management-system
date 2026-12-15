"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { selectReportDefects } = require("../services/productionTempDefectSource");
const source = fs.readFileSync(path.join(__dirname, "../services/productionTempSubmissionService.js"), "utf8");
// Invoke the real exported guard with its policy and quantity dependencies.
const { validateChildTotals: validate } = require("../domain/productionTempChildTotals");
const defect = (id, quantity) => ({ defect_type_id: id, quantity });
const line = (ng, defects) => ({ ng_quantity: ng, defects });
const total = (rows) => rows.reduce((sum, row) => sum + row.quantity, 0);
test("one machine 48 NG with missing parent details", () => {
    const rows = selectReportDefects([line(48, [defect(1,2),defect(2,8),defect(3,15),defect(4,23)])], []);
    assert.equal(total(rows),48);
    assert.doesNotThrow(() => validate({tt_ng:48,deduction_time:0}, rows, []));
});
test("stale or duplicate parent NG is never merged or used for machine reports", () => {
    const lines = [line(5,[defect(1,5)])];
    assert.deepEqual(selectReportDefects(lines,[defect(2,99)]),[defect(1,5)]);
    assert.equal(total(selectReportDefects(lines,[defect(1,5)])),5);
});
test("multiple lines use every line exactly once, preserve IDs and quantities", () => {
    const rows = selectReportDefects([line(4,[defect(1,4)]),line(3,[defect(1,1),defect(2,2)])],[defect(1,7)]);
    assert.deepEqual(rows,[defect(1,4),defect(1,1),defect(2,2)]);
    assert.doesNotThrow(() => validate({tt_ng:7,deduction_time:0},rows,[]));
});
test("manual and legacy no-line reports keep parent NG", () => {
    const rows=[defect(1,3),defect(2,1)];
    assert.deepEqual(selectReportDefects([],rows),rows);
    assert.deepEqual(selectReportDefects(undefined,rows),rows);
    assert.doesNotThrow(()=>validate({tt_ng:4,deduction_time:0},rows,[]));
});
test("zero-NG machine ignores stale root defects",()=>{
    const rows=selectReportDefects([line(0,[])],[defect(1,5)]);
    assert.deepEqual(rows,[]);
    assert.doesNotThrow(()=>validate({tt_ng:0,deduction_time:0},rows,[]));
});
test("genuine NG mismatch remains blocked, never invent a breakdown",()=>{
    assert.throws(()=>validate({tt_ng:5,deduction_time:0},selectReportDefects([line(5,[])],[defect(1,5)]),[]),{code:"NG_DETAIL_TOTAL_MISMATCH"});
    assert.throws(()=>validate({tt_ng:5,deduction_time:0},[defect(1,4)],[]),{code:"NG_DETAIL_TOTAL_MISMATCH"});
});
test("deduction guard and split-child validation remain unchanged",()=>{
    assert.throws(()=>validate({tt_ng:0,deduction_time:1},[],[]),{code:"DEDUCTION_DETAIL_TOTAL_MISMATCH"});
    assert.doesNotThrow(()=>validate({tt_ng:0,deduction_time:1.17},[],[{hours:70/60}]));
    assert.match(source,/validateChildTotals\(childData, resolved.defects, resolved.deductions\)/);
    assert.match(source,/selectReportDefects\(machineLines, defectsInput\)/);
    assert.match(source,/resolveMasterDetails\(data.process_id, reportDefects, deductionsInput, db\)/);
});

test("K2 explicit machine E uses line detail, legacy keeps parent deduction input",async()=>{
 const start=source.indexOf("const resolved = k2.present && machineLines.length");
 assert.ok(start>=0);
 const end=source.indexOf(";",start);
 const expression=source.slice(start,end).replace("const resolved = ","return ");
 const run=Object.getPrototypeOf(async function(){}).constructor("k2","machineLines","data","reportDefects","deductionsInput","db","resolveMasterDetails",expression);
 const parent=[{hours:1}], line=[{hours:2}], spy=async(p,d,e)=>e;
 assert.deepEqual(await run({present:true},[{deductions:line}],{process_id:5},[],parent,null,spy),line);
 assert.deepEqual(await run({present:false},[{deductions:line}],{process_id:4},[],parent,null,spy),parent);
 assert.deepEqual(await run({present:false},[{deductions:line}],{process_id:5},[],parent,null,spy),parent);
});

test("EP rejects absent NG and fractional details, CAN preserves exact hundredths",()=>{
    assert.throws(()=>validate({process_id:7,deduction_time:0},[],[]),{code:"NG_DETAIL_QUANTITY_INVALID"});
    assert.throws(()=>validate({process_id:7,tt_ng:1,deduction_time:0},[defect(1,.5)],[]),{code:"NG_DETAIL_QUANTITY_INVALID"});
    assert.doesNotThrow(()=>validate({process_id:60002,tt_ng:.3,deduction_time:0},[defect(1,.1),defect(2,.2)],[]));
});
