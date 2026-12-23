'use strict';
// Manual, TEST-only schema preparation. Never imported by API or seed startup.
// Historical source: migration 059 (commit 1bbfc615206380c5d64fdae6f82d3390065e2b10).
const { assertTestSeedIdentity } = require('../services/testSeedGuard');

const EXPECTED_DB = 'worker_management_test';
const TYPE_RE = /^varchar\(10\)$/i;
const NAME_CUT = /^Máy cắt số [0-9]+$/u;
const NAME_LONG = /^Máy lồng số [0-9]+$/u;

async function assertIdentity(connection, env) {
  if (env.KTC_CLOUDFLARE_WORKER === 'true' || globalThis.__KTC_CLOUDFLARE_WORKER) {
    throw new Error('TEST_GC_MIGRATION_WORKER_FORBIDDEN');
  }
  if (env.DB_NAME !== EXPECTED_DB || env.KTC_TEST_SEED_DATABASE !== EXPECTED_DB || await assertTestSeedIdentity(connection, env) !== EXPECTED_DB) {
    throw new Error('TEST_GC_MIGRATION_DATABASE_MISMATCH');
  }
}
async function getColumn(connection) {
  const [rows] = await connection.query(
    "SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='machines' AND COLUMN_NAME='gc_work_type'"
  );
  if (rows.length > 1) throw new Error('TEST_GC_MIGRATION_COLUMN_AMBIGUOUS');
  return rows[0] || null;
}
function assertColumn(column) {
  if (!column || !TYPE_RE.test(String(column.COLUMN_TYPE)) ||
      column.IS_NULLABLE !== 'YES' || column.COLUMN_DEFAULT != null) {
    throw new Error('TEST_GC_MIGRATION_COLUMN_INCOMPATIBLE');
  }
}
async function prepareTestGcWorkType(pool, env = process.env) {
  const connection = await pool.getConnection();
  try {
    await assertIdentity(connection, env);
    const [tables] = await connection.query(
      "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('machines','processes') AND TABLE_TYPE='BASE TABLE'"
    );
    if (new Set(tables.map(r => r.TABLE_NAME)).size !== 2) throw new Error('TEST_GC_MIGRATION_BASE_TABLE_MISSING');
    const [columns] = await connection.query(
      "SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='machines' AND COLUMN_NAME IN ('id','process_id','machine_name')) OR (TABLE_NAME='processes' AND COLUMN_NAME IN ('id','process_code')))"
    );
    const found = new Set(columns.map(r => r.TABLE_NAME + '.' + r.COLUMN_NAME));
    for (const name of ['machines.id','machines.process_id','machines.machine_name','processes.id','processes.process_code']) {
      if (!found.has(name)) throw new Error('TEST_GC_MIGRATION_BASE_COLUMN_MISSING');
    }
    let column = await getColumn(connection);
    if (column) assertColumn(column);
    // Validate existing values before any DDL/DML. Never overwrite a configured type.
    if (column) {
      const [invalid] = await connection.query(
        "SELECT COUNT(*) AS total FROM machines WHERE gc_work_type IS NOT NULL AND gc_work_type NOT IN ('CUT','LONG')"
      );
      if (Number(invalid[0]?.total) !== 0) throw new Error('TEST_GC_MIGRATION_INVALID_EXISTING_VALUE');
    }
    const [candidates] = await connection.query(
      "SELECT m.id,m.machine_name FROM machines m JOIN processes p ON p.id=m.process_id WHERE UPPER(TRIM(p.process_code))='GC' ORDER BY m.id"
    );
    const mapped = [];
    for (const row of candidates) {
      const name = String(row.machine_name ?? '');
      const type = NAME_CUT.test(name) ? 'CUT' : NAME_LONG.test(name) ? 'LONG' : null;
      if (type) mapped.push({ id: row.id, name, type });
    }
    // Existing classifications must agree with the approved name-based mapping
    // before any potentially irreversible DDL is attempted.
    if (column) {
      const [existing] = await connection.query(
        "SELECT m.id,m.machine_name,m.gc_work_type FROM machines m JOIN processes p ON p.id=m.process_id WHERE UPPER(TRIM(p.process_code))='GC' AND m.gc_work_type IS NOT NULL"
      );
      for (const row of existing) {
        const name = String(row.machine_name ?? '');
        const expectedType = NAME_CUT.test(name) ? 'CUT' : NAME_LONG.test(name) ? 'LONG' : null;
        if (expectedType && row.gc_work_type !== expectedType) throw new Error('TEST_GC_MIGRATION_EXISTING_MAPPING_CONFLICT');
      }
    }
    // Require a reviewed, explicit mapping supplied by the owner. No inferred
    // classification or writes are permitted from this module without it.
    if (env.KTC_TEST_GC_MAPPING_APPROVED !== 'true') throw new Error('TEST_GC_MIGRATION_MAPPING_APPROVAL_REQUIRED');
    let expected;
    try { expected = JSON.parse(env.KTC_TEST_GC_APPROVED_MAPPING_JSON || 'null'); }
    catch { throw new Error('TEST_GC_MIGRATION_MAPPING_INVALID_JSON'); }
    if (!Array.isArray(expected) || expected.length !== mapped.length ||
        expected.some((entry, i) => !entry || String(entry.id) !== String(mapped[i].id) ||
          entry.machine_name !== mapped[i].name || entry.gc_work_type !== mapped[i].type)) {
      throw new Error('TEST_GC_MIGRATION_MAPPING_MISMATCH');
    }
    await assertIdentity(connection, env);
    if (!column) {
      // DDL implicitly commits; never promise an atomic rollback.
      try {
        await connection.query('ALTER TABLE machines ADD COLUMN gc_work_type VARCHAR(10) NULL');
      } catch (error) {
        if (error?.code !== 'ER_DUP_FIELDNAME' && Number(error?.errno) !== 1060) throw error;
      }
      column = await getColumn(connection);
      assertColumn(column);
    }
    // DDL cannot share an atomic transaction with DML in TiDB/MySQL.
    // All backfill writes below are transactional; a failed mapping check rolls them back.
    await assertIdentity(connection, env);
    // No automatic retry: an ambiguous commit result must be inspected by Owner.
    await connection.beginTransaction();
    try {
      const [locked] = await connection.query(
        "SELECT m.id,m.machine_name,m.gc_work_type,p.process_code FROM machines m JOIN processes p ON p.id=m.process_id WHERE UPPER(TRIM(p.process_code))='GC' ORDER BY m.id FOR UPDATE"
      );
      const current = locked.map(row => {
        const name = String(row.machine_name ?? '');
        const type = NAME_CUT.test(name) ? 'CUT' : NAME_LONG.test(name) ? 'LONG' : null;
        return { id: row.id, name, type, existing: row.gc_work_type };
      }).filter(row => row.type);
      if (current.length !== mapped.length || current.some((row, i) =>
        String(row.id) !== String(mapped[i].id) || row.name !== mapped[i].name || row.type !== mapped[i].type)) {
        throw new Error('TEST_GC_MIGRATION_CONCURRENT_MAPPING_CHANGE');
      }
      const [invalid] = await connection.query(
        "SELECT COUNT(*) AS total FROM machines WHERE gc_work_type IS NOT NULL AND gc_work_type NOT IN ('CUT','LONG')"
      );
      if (Number(invalid[0]?.total) !== 0) throw new Error('TEST_GC_MIGRATION_INVALID_EXISTING_VALUE');
      for (const entry of current) {
        if (entry.existing != null) {
          if (entry.existing !== entry.type) throw new Error('TEST_GC_MIGRATION_EXISTING_MAPPING_CONFLICT');
          continue;
        }
        await assertIdentity(connection, env);
        const [result] = await connection.query(
          "UPDATE machines m JOIN processes p ON p.id=m.process_id SET m.gc_work_type=? WHERE m.id=? AND m.machine_name=? AND UPPER(TRIM(p.process_code))='GC' AND m.gc_work_type IS NULL",
          [entry.type, entry.id, entry.name]
        );
        if (Number(result.affectedRows) !== 1) throw new Error('TEST_GC_MIGRATION_CONCURRENT_WRITE');
      }
      await assertIdentity(connection, env);
      await connection.commit();
    } catch (error) {
      try { await connection.rollback(); }
      catch (rollbackError) { throw new AggregateError([error, rollbackError], 'TEST_GC_MIGRATION_ROLLBACK_FAILED'); }
      throw error;
    }
    return { status: 'prepared', mapped: mapped.length };
  } finally {
    await connection.release();
  }
}
module.exports = { prepareTestGcWorkType };
