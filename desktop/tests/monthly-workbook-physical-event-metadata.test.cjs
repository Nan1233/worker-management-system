"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPhysicalMachineMetadata } = require("../electron/monthlyWorkbookPhysicalEvents.cjs");
const { machineEventDeductionSnapshot, addPhysicalMachineEventsMetadata } = createPhysicalMachineMetadata({
  asText: (value) => String(value ?? "").trim(),
  asNumber: (value) => value == null || value === "" ? null : Number(value),
});

test("physical deduction is unknown without authoritative event total; worker deductions never substitute", () => {
  assert.deepEqual(machineEventDeductionSnapshot({}), {hours:null,detailsJson:null,status:"PHYSICAL_DEDUCTION_UNKNOWN"});
  assert.equal(machineEventDeductionSnapshot({deduction_time_hours:0.5}).status,"PHYSICAL_DEDUCTION_UNKNOWN");
  assert.equal(machineEventDeductionSnapshot({machine_time_hours:2,physical_deduction_hours:0}).status,"NO_DEDUCTION_RECORDED");
});
test("authoritative machine deduction total is recorded independently", () => {
  const snapshot=machineEventDeductionSnapshot({machine_time_hours:2,physical_deduction_hours:0.25});
  assert.deepEqual(snapshot,{hours:0.25,detailsJson:null,status:"TOTAL_ONLY_NO_BREAKDOWN"});
});

test("metadata emits one row per physical event regardless of participant lines", () => {
  const sheets = new Map();
  const workbook = {
    getWorksheet: (name) => sheets.get(name),
    removeWorksheet: (id) => sheets.delete(id),
    addWorksheet(name) {
      const sheet = { id: name, rows: [], addRow(row) { this.rows.push(row); } };
      sheets.set(name, sheet);
      return sheet;
    },
  };
  const data = {
    reports: [{ machineLines: [
      { machine_event_id: 55, deduction_time_hours: 0.5 },
      { machine_event_id: 55, deduction_time_hours: 0.5 },
    ] }],
    physicalMachineEvents: [{ id: 55, status: "approved", machine_code: "C2556", physical_ok_quantity: 100, machine_time_hours: 2, physical_deduction_hours: 0.5 }, { id: 55, status: "approved", machine_code: "C2556" }],
  };
  const sheet = addPhysicalMachineEventsMetadata(workbook, data);
  assert.equal(sheet.state, "veryHidden");
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[1][0], 55);
  assert.equal(sheet.rows[1][14], 0.5);
  assert.equal(sheet.rows[1][16], "TOTAL_ONLY_NO_BREAKDOWN");
});

test("physical deduction cannot exceed known machine duration", () => {
  assert.equal(machineEventDeductionSnapshot({physical_deduction_hours:0}).hours,null);
  assert.equal(machineEventDeductionSnapshot({machine_time_hours:2,physical_deduction_hours:3}).status,"PHYSICAL_DEDUCTION_UNKNOWN");
  assert.equal(machineEventDeductionSnapshot({machine_time_hours:-1,physical_deduction_hours:0}).hours,null);
  assert.equal(machineEventDeductionSnapshot({machine_time_hours:2,physical_deduction_hours:2}).hours,2);
});
