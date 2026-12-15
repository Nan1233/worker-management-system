"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createExcelBackupRetention } = require("../electron/excelBackupRetention.cjs");

async function withTempDir(task) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ktc-backups-"));
  try { await task(dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test("completed months keep newest backup per workbook series and current month stays untouched", async () => {
  await withTempDir(async (dir) => {
    const previous = path.join(dir, "2026", "10");
    const current = path.join(dir, "2026", "11");
    await fs.mkdir(previous, { recursive: true });
    await fs.mkdir(current, { recursive: true });
    for (const file of ["a_2026-10-01.xlsx", "a_2026-10-02.xlsx", "b_2026-10-01.xlsx", "b_2026-10-03.xlsx", "unknown.xlsx"]) {
      await fs.writeFile(path.join(previous, file), file);
      await fs.writeFile(path.join(current, file), file);
    }
    const events = [];
    const { compactCompletedBackupMonths } = createExcelBackupRetention({ writeLog: async (...args) => events.push(args) });
    await compactCompletedBackupMonths(dir, "2026", "11");
    assert.deepEqual((await fs.readdir(previous)).sort(), ["a_2026-10-02.xlsx", "b_2026-10-03.xlsx", "unknown.xlsx"]);
    assert.deepEqual((await fs.readdir(current)).sort(), ["a_2026-10-01.xlsx", "a_2026-10-02.xlsx", "b_2026-10-01.xlsx", "b_2026-10-03.xlsx", "unknown.xlsx"]);
    assert.equal(events[0][1], "EXCEL_BACKUP_MONTH_COMPACTED");
    assert.equal(events[0][2].removedCount, 2);
    assert.equal(await fs.readFile(path.join(previous, "a_2026-10-02.xlsx"), "utf8"), "a_2026-10-02.xlsx");
    assert.equal(await fs.readFile(path.join(previous, "b_2026-10-03.xlsx"), "utf8"), "b_2026-10-03.xlsx");
  });
});

test("retention keeps the newest date when daily policy is one and other limits are zero", async () => {
  await withTempDir(async (dir) => {
    const older = "backup_2026-10-01.xlsx";
    const newer = "backup_2026-10-02.xlsx";
    await fs.writeFile(path.join(dir, older), "old");
    await fs.writeFile(path.join(dir, newer), "new");
    const { pruneExcelBackupRetention } = createExcelBackupRetention();
    await pruneExcelBackupRetention(dir, { daily: 1, weekly: 0, monthly: 0 });
    assert.deepEqual(await fs.readdir(dir), [newer]);
  });
});

test("invalid calendar suffix cannot cause deletion of a recoverable workbook", async () => {
  await withTempDir(async (dir) => {
    const ExcelJS = require("exceljs");
    const folder = path.join(dir, "2026", "02");
    await fs.mkdir(folder, { recursive: true });
    const names = ["report_2026-02-28.xlsx", "report_2026-02-30.xlsx"];
    for (const name of names) {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("Production");
      sheet.getCell("A1").value = 40;
      sheet.getCell("B1").value = { formula: "A1*2", result: 80 };
      sheet.getCell("B1").numFmt = "0.00";
      await book.xlsx.writeFile(path.join(folder, name));
    }
    const before = await Promise.all(names.map(name => fs.readFile(path.join(folder, name))));
    const retention = createExcelBackupRetention();
    await retention.compactCompletedBackupMonths(dir, "2026", "03");
    await retention.pruneExcelBackupRetention(dir, { daily: 1, weekly: 0, monthly: 0 });
    for (const [i, name] of names.entries()) {
      assert.deepEqual(await fs.readFile(path.join(folder, name)), before[i]);
      const restored = new ExcelJS.Workbook();
      await restored.xlsx.readFile(path.join(folder, name));
      assert.deepEqual(restored.getWorksheet("Production").getCell("B1").value, { formula: "A1*2", result: 80 });
      assert.equal(restored.getWorksheet("Production").getCell("B1").numFmt, "0.00");
    }
  });
});
