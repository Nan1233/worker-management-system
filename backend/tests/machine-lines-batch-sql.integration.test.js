'use strict';
// Real SQL test: dedicated synthetic loopback database only. All writes rolled back.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const { localSqlIntegrationConfig, verifyScratchDatabase } = require('./helpers/localSqlIntegrationConfig.cjs');
const skip = process.env.KTC_IT_ALLOW_LOCAL_SQL === 'YES' ? false : 'Explicit local SQL opt-in required';

test('machine lines + defects: batch write, replace and retry against a real SQL engine', { skip }, async () => {
  const mysql = require('mysql2');
  const config = localSqlIntegrationConfig();
  const pool = mysql.createPool(config);
  const original = Module._load;
  let conn;
  let transactionStarted = false;
  try {
    await verifyScratchDatabase(pool, config);
    Module._load = function (request, ...rest) { return /config\/db$/.test(request) ? pool : original.call(this, request, ...rest); };
    let create;
    try { create = require(path.join(__dirname, '..', 'models', 'productionTempCreateModel.js')); }
    finally { Module._load = original; }
    conn = await pool.promise().getConnection();
    // All queries, including verification reads, use one transactional connection.
    const raw = conn.connection;
    const q = async (sql, p = []) => (await conn.query(sql,p))[0];
    const engines = await q("SELECT TABLE_NAME AS name, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('production_temp_machine_lines','production_temp_machine_defects')");
    assert.equal(engines.length,2,'Both scratch tables required');
    assert.ok(engines.every(row=>String(row.engine).toUpperCase()==='INNODB'),'Rollback requires InnoDB');
    const triggers = await q("SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE IN ('production_temp_machine_lines','production_temp_machine_defects')");
    assert.equal(triggers.length,0,'Scratch tables must not have triggers');
    await conn.beginTransaction();
    transactionStarted = true;
  const D = (id, code, quantity) => ({ defect_type_id: id, defect_code: code, defect_name: `N${code}`, quantity });
  const L = (i, defects) => ({ machine_code: `M0${5 + i}`, product_code: `P${i + 1}`, machine_id: 10 + i, product_standard_id: 1, standard_version_id: 9, machine_standard_id: null, machine_time_hours: 2 + i, standard_output: 500, standard_source: 'PRODUCT_VERSION', exclude_kqd_from_tt: 0, ok_quantity: 100 + i, ng_quantity: defects.reduce((s, d) => s + d.quantity, 0), maximum_output: 1000, deduction_time_hours: 0.5 * i, deductions: [], counted_output: 100, earned_standard_hours: 0.2, defects });
  const ID = 987001;
  const dump = () => q(`SELECT l.sort_order, l.machine_code, l.ok_quantity ok, l.ng_quantity ng, d.defect_code, d.quantity FROM production_temp_machine_lines l LEFT JOIN production_temp_machine_defects d ON d.machine_line_id = l.id WHERE l.temp_report_id = ? ORDER BY l.sort_order, d.defect_code`, [ID]);
    const baseline = await q('SELECT (SELECT COUNT(*) FROM production_temp_machine_lines) AS lines_count, (SELECT COUNT(*) FROM production_temp_machine_defects) AS defects_count');
    assert.equal(Number(baseline[0].lines_count),0,'Scratch line table must be empty');
    assert.equal(Number(baseline[0].defects_count),0,'Scratch defect table must be empty');
    const existing = await q('SELECT id FROM production_temp_machine_lines WHERE temp_report_id=? LIMIT 1 FOR UPDATE', [ID]);
    assert.equal(existing.length,0,'Synthetic fixture ID must be unused before testing');
    await create.replaceMachineLines(ID, [L(0, [D(1, 'A', 2), D(2, 'B', 3)]), L(1, [D(1, 'A', 4)]), L(2, []), L(3, [D(3, 'C', 1), D(1, 'A', 1)])], raw, { isNewReport: true });
    let rows = await dump();
    assert.deepEqual(rows.map((r) => [r.sort_order, r.machine_code, r.defect_code, r.quantity]), [[1, 'M05', 'A', 2], [1, 'M05', 'B', 3], [2, 'M06', 'A', 4], [3, 'M07', null, null], [4, 'M08', 'A', 1], [4, 'M08', 'C', 1]]);
    assert.deepEqual([...new Set(rows.map((r) => `${r.machine_code}:${r.ok}:${r.ng}`))], ['M05:100:5', 'M06:101:4', 'M07:102:0', 'M08:103:2']);
    const old = await q('SELECT * FROM production_temp_machine_lines WHERE temp_report_id = ? ORDER BY sort_order, id', [ID]);
    await create.replaceMachineLines(ID, [L(0, [D(1, 'A', 9)]), L(1, [])], raw, { oldLines: old, preserveEventLinks: true });
    await create.replaceMachineLines(ID, [L(0, [D(1, 'A', 9)]), L(1, [])], raw, {}); // retry: same result, no duplicates
    rows = await dump();
    assert.deepEqual(rows.map((r) => [r.sort_order, r.machine_code, r.defect_code, r.quantity]), [[1, 'M05', 'A', 9], [2, 'M06', null, null]]);
    const orphans = await q('SELECT COUNT(*) n FROM production_temp_machine_defects d LEFT JOIN production_temp_machine_lines l ON l.id = d.machine_line_id WHERE l.id IS NULL');
    assert.equal(Number(orphans[0].n), 0);
    await conn.rollback();
    transactionStarted = false;
    assert.deepEqual(await dump(), [], 'Rollback must remove all inserted lines');
    const after = await q('SELECT COUNT(*) n FROM production_temp_machine_defects');
    assert.equal(Number(after[0].n),0,'Rollback must leave empty scratch defect table');
  } finally {
    try {
      if (transactionStarted) await conn.rollback();
    } finally {
      if (conn) conn.release();
      Module._load = original;
      await pool.promise().end();
    }
  }
});
