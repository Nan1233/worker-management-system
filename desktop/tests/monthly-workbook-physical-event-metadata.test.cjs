"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPhysicalMachineMetadata } = require("../electron/monthlyWorkbookPhysicalEvents.cjs");
const { machineEventDeductionSnapshot, addPhysicalMachineEventsMetadata } = createPhysicalMachineMetadata({
  asText: (value) => String(value ?? "").trim(),
  asNumber: (value) => value == null || value === "" ? null : Number(value),
});

test("missing physical snapshot stays unknown regardless of participant deductions", () => {
  for (const event of [{}, { physical_deduction_hours: null }, { physical_deduction_hours: "" }, { physical_deduction_hours: -1 }, { physical_deduction_hours: "invalid" }]) {
    assert.deepEqual(machineEventDeductionSnapshot({ ...event, participant_lines: [{ deduction_time_hours: 0.5 }, { deduction_time_hours: 1 }] }), { hours: null, detailsJson: null, status: "PHYSICAL_DEDUCTION_UNKNOWN" });
  }
});

test("authoritative machine deduction is recorded once, never inferred from workers", () => {
  const event = { physical_deduction_hours: 0.25, participant_lines: [{ deductions: [{ deduction_type_id: 2, hours: 1 }] }, { deduction_time_hours: 2 }] };
  assert.deepEqual(machineEventDeductionSnapshot(event), { hours: 0.25, detailsJson: null, status: "TOTAL_ONLY_NO_BREAKDOWN" });
  assert.deepEqual(machineEventDeductionSnapshot({ ...event, physical_deduction_hours: 0 }), { hours: 0, detailsJson: null, status: "NO_DEDUCTION_RECORDED" });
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
      { machine_event_id: 55, deduction_time_hours: 0.25 },
      { machine_event_id: 55, deduction_time_hours: 1.25 },
    ] }],
    physicalMachineEvents: [{ id: 55, machine_code: "C2556", physical_ok_quantity: 100, machine_time_hours: 2, physical_deduction_hours: 0.5 }, { id: 55, machine_code: "C2556" }],
  };
  const sheet = addPhysicalMachineEventsMetadata(workbook, data);
  assert.equal(sheet.state, "veryHidden");
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[1][0], 55);
  assert.equal(sheet.rows[1][14], 0.5);
  assert.equal(sheet.rows[1][16], "TOTAL_ONLY_NO_BREAKDOWN");
});

test("actual XLSX round trip preserves physical snapshot, zero and unknown separately", async () => {
  const ExcelJS = require("exceljs");
  const workbook = new ExcelJS.Workbook();
  addPhysicalMachineEventsMetadata(workbook, {
    reports: [{ machineLines: [{ machine_event_id: 55, deduction_time_hours: 1 }, { machine_event_id: 55, deduction_time_hours: 2 }] }],
    physicalMachineEvents: [
      { id: 55, machine_time_hours: 2, physical_deduction_hours: 0.5 },
      { id: 55, machine_time_hours: 2, physical_deduction_hours: 0.5 },
      { id: 56, machine_time_hours: 3, physical_deduction_hours: 0 },
      { id: 57, machine_time_hours: 4, physical_deduction_hours: null },
    ],
  });
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(await workbook.xlsx.writeBuffer());
  const sheet = restored.getWorksheet("_KTC_MACHINE_EVENTS");
  assert.equal(sheet.state, "veryHidden");
  assert.equal(sheet.rowCount, 4);
  assert.deepEqual([2,3,4].map(row => sheet.getCell(row, 1).value), [55,56,57]);
  assert.deepEqual([2,3,4].map(row => sheet.getCell(row, 11).value), [2,3,4]);
  assert.deepEqual([2,3,4].map(row => sheet.getCell(row, 15).value), [0.5,0,null]);
  assert.deepEqual([2,3,4].map(row => sheet.getCell(row, 17).value), ["TOTAL_ONLY_NO_BREAKDOWN","NO_DEDUCTION_RECORDED","PHYSICAL_DEDUCTION_UNKNOWN"]);
});
