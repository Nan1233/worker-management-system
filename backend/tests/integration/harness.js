'use strict';

// Real-database HTTP integration harness.
//
// It builds a throw-away database from the repository's own SQL
// (canonical snapshot + migrations 026+), boots the real Express app on an
// ephemeral port and drives it with fetch(). Nothing is mocked.
//
// Enable with:
//   KTC_IT_DB_HOST=127.0.0.1 KTC_IT_DB_PORT=3306 KTC_IT_DB_USER=... \
//   KTC_IT_DB_PASSWORD=... KTC_IT_DB_NAME=ktc_it_main npm run test:integration
//
// Safety: KTC_IT_DB_NAME must start with "ktc_it_". Every table in it is DROPPED and
// rebuilt on each run, so never point it at a real database.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const env = process.env;
const BACKEND_DIR = path.resolve(__dirname, '..', '..');
const TEST_DB = String(env.KTC_IT_DB_NAME || '').trim();
const { validateTarget, verifyIdentity, assertRuntime, runInitializer } = require('./disposableGuard.cjs');
const configured = Boolean(env.KTC_IT_DB_HOST || env.KTC_IT_DB_USER || env.KTC_IT_DB_NAME);
const target = configured ? validateTarget(env) : null;
const enabled = Boolean(target);
const skipReason = enabled
  ? false
  : 'Set KTC_IT_DB_HOST/KTC_IT_DB_USER/KTC_IT_DB_PASSWORD and KTC_IT_DB_NAME=ktc_it_* to run real-DB integration tests';

if (enabled) {
  // The app reads its configuration at require() time, so set it first.
  env.DB_HOST = env.KTC_IT_DB_HOST;
  env.DB_PORT = env.KTC_IT_DB_PORT || '3306';
  env.DB_USER = env.KTC_IT_DB_USER;
  env.DB_PASSWORD = env.KTC_IT_DB_PASSWORD || '';
  env.DB_NAME = TEST_DB;
  env.DB_SSL = 'false';
  // Set even empty values so dotenv's default non-overriding load cannot select a remote adapter.
  env.KTC_CLOUDFLARE_WORKER = 'false';
  for (const key of ['TIDB_DATABASE_URL','TIDB_URL','DATABASE_URL','DB_URL']) env[key] = '';
  env.NODE_ENV = 'test';
  env.PORT = '0';
  env.JWT_SECRET = env.JWT_SECRET || 'integration-test-secret-integration-test-secret';
  env.STARTUP_FAILURE_EXIT_MS = '3600000';
  env.API_RATE_LIMIT = '100000';
  env.LOGIN_ACCOUNT_RATE_LIMIT = '100000';
  env.LOGIN_NETWORK_RATE_LIMIT = '100000';
  env.WORKER_REPORT_RATE_LIMIT = '100000';
}

const migrationNumber = (file) => Number(String(file).split('_')[0]);

async function applyMigration(connection, file, sql) {
  // MySQL disposable CI lacks TiDB's ADD COLUMN IF NOT EXISTS syntax.
  if (file === '064_gc_kqd_first_enabled.sql') {
    const statement = 'ALTER TABLE product_standards ADD COLUMN IF NOT EXISTS gc_kqd_first_enabled TINYINT NOT NULL DEFAULT 0;';
    if (!sql.includes(statement)) throw new Error('Migration 064 compatibility statement changed');
    const [columns] = await connection.query(
      "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='product_standards' AND COLUMN_NAME='gc_kqd_first_enabled'"
    );
    sql = sql.replace(statement, columns.length ? '' : statement.replace(' IF NOT EXISTS', ''));
  }
  if (file === '065_gc_independent_accounting.sql') {
    const statement = 'ALTER TABLE machine_production_events\n  ADD COLUMN physical_deduction_hours DECIMAL(12,4) NULL;';
    if (!sql.includes(statement)) throw new Error('Migration 065 compatibility statement changed');
    const [columns] = await connection.query(
      "SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='machine_production_events' AND COLUMN_NAME='physical_deduction_hours'"
    );
    if (columns.length) {
      const column=columns[0];
      if (column.COLUMN_TYPE !== 'decimal(12,4)' || column.IS_NULLABLE !== 'YES' || column.COLUMN_DEFAULT !== null)
        throw new Error('Migration 065 existing physical deduction column has incompatible definition');
      sql=sql.replace(statement,'');
    }
  }
  if (file === '066_gc_worker_group_version.sql') {
    const statement = 'ALTER TABLE gc_worker_report_groups ADD COLUMN group_version BIGINT NOT NULL DEFAULT 1;';
    if (!sql.includes(statement)) throw new Error('Migration 066 compatibility statement changed');
    const [columns] = await connection.query(
      "SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='gc_worker_report_groups' AND COLUMN_NAME='group_version'"
    );
    if (columns.length) {
      const column = columns[0];
      if (columns.length !== 1 || column.COLUMN_TYPE !== 'bigint' || column.IS_NULLABLE !== 'NO' ||
          String(column.COLUMN_DEFAULT) !== '1' || column.EXTRA !== '')
        throw new Error('Migration 066 existing group_version column has incompatible definition');
      sql = sql.replace(statement, '');
      if (!sql.split('\n').some(line => line.trim() && !line.trim().startsWith('--'))) return;
    }
  }
  return connection.query(sql);
}

async function buildDatabase(connection) {
  {
    // Drop tables instead of the database so a restricted DB user is enough.
    const existing = await verifyIdentity(connection, TEST_DB, true);
    if (existing.length) {
      await connection.query('SET FOREIGN_KEY_CHECKS=0');
      for (const row of existing) await connection.query(`DROP TABLE IF EXISTS \`${row.name}\``);
      await connection.query('SET FOREIGN_KEY_CHECKS=1');
    }

    await verifyIdentity(connection, TEST_DB);
    const canonical = fs.readFileSync(path.join(BACKEND_DIR, 'database', 'KTC_FULL_DATABASE_CANONICAL_20260817.sql'), 'utf8')
      .replace(/^DROP DATABASE IF EXISTS worker_management;\s*$/m, '')
      .replace(/^CREATE DATABASE worker_management CHARACTER SET utf8mb4;\s*$/m, '')
      .replace(/^USE worker_management;\s*$/m, '');
    await connection.query(canonical);

    // Archived 027/028/059 were removed from the production migration directory.
    // Replay their missing structural changes from the pinned test-only archive.
    await connection.query(fs.readFileSync(path.join(__dirname, 'browser-schema-archive.sql'), 'utf8'));
    const migrations = fs.readdirSync(path.join(BACKEND_DIR, 'migrations'))
      .filter((file) => /^\d{3}_.*\.sql$/.test(file) && migrationNumber(file) >= 26)
      .sort();
    for (const file of migrations) {
      await verifyIdentity(connection, TEST_DB);
      // The canonical snapshot already includes the interval columns. Recreate
      // the pre-062 schema only in this disposable harness, then exercise the
      // actual migration (including the shared-capacity data update).
      if (file === '062_gc_machine_participation_intervals.sql') {
        for (const table of ['production_temp_machine_lines', 'production_report_machine_lines']) {
          const [columns] = await connection.query(
            "SELECT COLUMN_NAME AS name FROM information_schema.columns WHERE table_schema=? AND table_name=? AND COLUMN_NAME IN ('participation_start_at','participation_end_at')",
            [TEST_DB, table]
          );
          if (columns.length === 2) {
            await connection.query(`ALTER TABLE \`${table}\` DROP COLUMN participation_end_at, DROP COLUMN participation_start_at`);
          } else if (columns.length !== 0) {
            throw new Error(`Unexpected partial interval schema in ${table}`);
          }
        }
      }
      if (file === '067_manual_idempotency_lookup_indexes.sql') {
        const [metadata] = await connection.query("SELECT COLUMN_NAME,COLUMN_TYPE,COLLATION_NAME,IS_NULLABLE,EXTRA,GENERATION_EXPRESSION,HEX(GENERATION_EXPRESSION) AS expression_hex FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND COLUMN_NAME IN ('ktc_gc_group_prefix','ktc_mai_group_prefix')");
        console.log('TASK16B_MIGRATION_METADATA', JSON.stringify(metadata));
      }
      await applyMigration(connection, file, fs.readFileSync(path.join(BACKEND_DIR, 'migrations', file), 'utf8'));
      if (file === '067_manual_idempotency_lookup_indexes.sql') {
        // Fresh canonical, old schema upgrade, rerun, and drift rejection.
        // Only the guarded disposable initializer can execute this DDL.
        const migration = fs.readFileSync(path.join(BACKEND_DIR, 'migrations', file), 'utf8');
        const readShape = async () => {
          const [columns] = await connection.query("SELECT COLUMN_NAME,COLUMN_TYPE,COLLATION_NAME,IS_NULLABLE,EXTRA,GENERATION_EXPRESSION FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND COLUMN_NAME IN ('ktc_gc_group_prefix','ktc_mai_group_prefix') ORDER BY COLUMN_NAME");
          const [indexes] = await connection.query("SELECT INDEX_NAME,NON_UNIQUE,SEQ_IN_INDEX,COLUMN_NAME,SUB_PART FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND INDEX_NAME IN ('idx_ktc_worker_request','idx_ktc_gc_group','idx_ktc_mai_group') ORDER BY INDEX_NAME,SEQ_IN_INDEX");
          return {columns,indexes};
        };
        const assert = require('node:assert/strict');
        const fresh = await readShape();
        assert.equal(fresh.columns.length,2);
        assert.equal(fresh.indexes.length,6);
        await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_worker_request, DROP INDEX idx_ktc_gc_group, DROP INDEX idx_ktc_mai_group, DROP COLUMN ktc_gc_group_prefix, DROP COLUMN ktc_mai_group_prefix');
        await applyMigration(connection,file,migration);
        assert.deepEqual(await readShape(),fresh);
        await applyMigration(connection,file,migration);
        assert.deepEqual(await readShape(),fresh);
        await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_gc_group, ADD INDEX idx_ktc_gc_group (ktc_gc_group_prefix,worker_id)');
        await assert.rejects(applyMigration(connection,file,migration),/KTC067_INCOMPATIBLE_idx_ktc_gc_group/i);
        await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_gc_group');
        await applyMigration(connection,file,migration);
        assert.deepEqual(await readShape(),fresh);
        console.log('TASK16B_MIGRATION_FRESH_UPGRADE_REPLAY_DRIFT_PASS');
      }
    }

    // Schema gaps that used to be patched here (product_standards.encoding_code, production_reports.updated_by,
    // standard_source width) are now closed by migration 060, so these tests exercise the repository's own SQL.

    // Keep master data (processes, machines, products, deduction/defect types);
    // drop every person, session and report so each test starts deterministic.
    const resetTables = [
      'users', 'workers', 'worker_processes', 'manager_processes', 'user_sessions',
      'user_permission_overrides', 'role_permission_overrides', 'activity_logs', 'notifications',
      'production_reports_temp', 'production_temp_deductions', 'production_temp_defects',
      'production_temp_machine_lines', 'production_temp_machine_defects',
      'production_reports', 'production_report_deductions', 'production_report_defects',
      'production_report_machine_lines', 'production_report_machine_defects', 'production_report_snapshots',
      'production_report_duplicate_locks', 'report_action_logs', 'report_edit_logs', 'report_versions',
      'report_edit_proposals', 'machine_production_events', 'machine_production_event_defects'
    ];
    // Check the current post-migration contract plus archived runtime structures.
    const { getCanonicalSchema, compareIndex } = require('../../services/canonicalSchemaContractService');
    const expected = getCanonicalSchema().tables;
    const [columns] = await connection.query('SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.columns WHERE table_schema=?', [TEST_DB]);
    const [indexes] = await connection.query('SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME FROM information_schema.statistics WHERE table_schema=?', [TEST_DB]);
    const missing = [];
    const hasColumn = (table, column) => columns.some(r => r.TABLE_NAME === table && r.COLUMN_NAME === column);
    for (const [table, contract] of Object.entries(expected)) {
      for (const column of Object.keys(contract.columns)) if (!hasColumn(table, column)) missing.push(table + '.' + column);
      for (const [name, index] of Object.entries(contract.indexes)) {
        const rows = indexes.filter(r => r.TABLE_NAME === table && r.INDEX_NAME.toLowerCase() === name);
        if (compareIndex(index, rows).length) missing.push(table + ':index:' + name);
      }
    }
    for (const table of resetTables) if (!columns.some(r => r.TABLE_NAME === table)) missing.push(table);
    for (const [table, names] of Object.entries({
      notifications: ['link_url','entity_type','entity_id'],
      machines: ['gc_work_type'],
      report_edit_proposals: ['id','report_id','proposer_user_id','proposer_role','reason','proposed_data','status','created_at','updated_at']
    })) for (const column of names) if (!hasColumn(table, column)) missing.push(table + '.' + column);
    for (const [table, name, keys] of [
      ['notifications','idx_notification_entity',['entity_type','entity_id']],
      ['report_edit_proposals','primary',['id']],
      ['report_edit_proposals','idx_rep_edit_proposals_report',['report_id']],
      ['report_edit_proposals','idx_rep_edit_proposals_user',['proposer_user_id']],
      ['report_edit_proposals','idx_rep_edit_proposals_status',['status']]
    ]) {
      const rows = indexes.filter(r => r.TABLE_NAME === table && r.INDEX_NAME.toLowerCase() === name);
      if (compareIndex({unique:name === 'primary',columns:keys}, rows).length) missing.push(table + ':index:' + name);
    }
    if (missing.length) throw new Error('Disposable schema preflight failed: ' + missing.join(', '));
    assert.equal(columns.some(r => r.TABLE_NAME === 'product_aliases'), false, 'migration 060 must remove aliases');
    const { verifyDatabaseSchema } = require('../../services/databaseSchemaService');
    const readiness = await verifyDatabaseSchema({executor:connection,startupOnly:true});
    assert.equal(readiness.ready,true,JSON.stringify(readiness));
    console.log('Disposable schema preflight PASS');
    await verifyIdentity(connection, TEST_DB);
    for (const table of resetTables) {
      await connection.query(`TRUNCATE TABLE \`${table}\``);
    }
  }
}

let server = null;
let baseUrl = '';
let dbModule = null;

async function start({ port = 0, host = '127.0.0.1', initializeDatabase = buildDatabase } = {}) {
  if (!enabled) throw new Error('Disposable database configuration required');
  assertRuntime(env, target, globalThis);
  const mysql = require('mysql2/promise');
  await runInitializer({ env, target, runtime: globalThis, connect: options => mysql.createConnection(options), initialize: initializeDatabase });
  // dotenv.config() in the backend uses existing environment values by default.
  // Pin adapter selection before loading any production module.
  assertRuntime(env, target, globalThis);
  if (require.cache[require.resolve(path.join(BACKEND_DIR, 'config', 'db'))] || require.cache[require.resolve(path.join(BACKEND_DIR, 'server.js'))]) {
    throw new Error('Backend loaded before disposable runtime validation');
  }
  const app = require(path.join(BACKEND_DIR, 'server.js')).app;
  dbModule = require(path.join(BACKEND_DIR, 'config', 'db'));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(port, host, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { baseUrl, db: dbModule.promise() };
}

async function stop() {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
  // server.js starts its own listener, keep-alive timer and schedulers on
  // require(); the test process is short-lived so exit explicitly.
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
}

async function request(method, url, { token, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: response.status, body: json, headers: response.headers };
}

// ── fixtures ────────────────────────────────────────────────────────────────

async function createUser(db, { username, fullName, role, password = 'Passw0rd!x', workerCode = null, processCodes = [], trainingPercent = 100 }) {
  const bcrypt = require('bcrypt');
  const hash = await bcrypt.hash(role === 'worker' ? crypto_random() : password, 4);
  const [userResult] = await db.query(
    'INSERT INTO users (username,password,full_name,role,status) VALUES (?,?,?,?,\'active\')',
    [username, hash, fullName || username, role]
  );
  const userId = userResult.insertId;
  let workerId = null;
  if (role === 'worker') {
    const [workerResult] = await db.query(
      'INSERT INTO workers (user_id,worker_code,training_percent,status) VALUES (?,?,?,\'active\')',
      [userId, workerCode || username, trainingPercent]
    );
    workerId = workerResult.insertId;
  }
  for (const code of processCodes) {
    const [[processRow]] = await db.query('SELECT id FROM processes WHERE process_code=?', [code]);
    if (role === 'worker') await db.query('INSERT INTO worker_processes (worker_id,process_id) VALUES (?,?)', [workerId, processRow.id]);
    else await db.query('INSERT INTO manager_processes (manager_id,process_id) VALUES (?,?)', [userId, processRow.id]);
  }
  return { userId, workerId, username, password, workerCode: workerCode || username, role };
}

function crypto_random() {
  return require('node:crypto').randomBytes(24).toString('hex');
}

async function loginWorker(workerCode) {
  const res = await request('POST', '/api/auth/login', { body: { username: workerCode, access_type: 'worker' } });
  return { ...res, token: res.body?.token || res.body?.accessToken };
}

async function loginManagement(username, password) {
  const res = await request('POST', '/api/auth/login', { body: { username, password, access_type: 'management' } });
  return { ...res, token: res.body?.token || res.body?.accessToken };
}

// ── report fixtures ─────────────────────────────────────────────────────────

/** YYYY-MM-DD in Vietnam time, shifted by `offsetDays` (default: yesterday). */
function vnDate(offsetDays = -1) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(Date.now() + offsetDays * 86400000));
  const v = Object.fromEntries(parts.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
  return `${v.year}-${v.month}-${v.day}`;
}

let requestCounter = 0;

/**
 * A valid manual (no machine) report for a no-machine process such as XLBV,
 * built from real master data in the database.
 */
async function manualReportBody(db, { processCode = 'XLBV', workDate = vnDate(-1), shift = 'A', ok = 100, ng = 0, actualHours = 7, deductionHours = 1, clientRequestId = null, productIndex = 0, productCode = null, standardOutput = null } = {}) {
  const [[proc]] = await db.query('SELECT id FROM processes WHERE process_code=?', [processCode]);
  const [products] = await db.query("SELECT product_code, standard_output FROM product_standards WHERE process_id=? AND status='active' ORDER BY id LIMIT 5", [proc.id]);
  const product = productCode ? { product_code: productCode, standard_output: standardOutput } : products[productIndex];
  const [[deduction]] = await db.query("SELECT id FROM deduction_types WHERE process_id=? AND status='active' ORDER BY id LIMIT 1", [proc.id]);
  requestCounter += 1;
  return {
    process_id: proc.id,
    work_date: workDate,
    shift,
    operation_mode: 'MANUAL',
    product_name: product.product_code,
    total_time: actualHours + deductionHours,
    actual_time: actualHours,
    deduction_time: deductionHours,
    standard_output: Number(standardOutput ?? product.standard_output),
    tt_ok: ok,
    tt_ng: ng,
    actual_output: ok + ng,
    ...(processCode === 'XLBV' ? { extra_data: { xlbv_mapping_v1: { version: 'xlbv-v1', classification: 'DIRECT', eligibleHours: actualHours } } } : {}),
    defects: [],
    deductions: deductionHours > 0 ? [{ deduction_type_id: deduction.id, hours: deductionHours }] : [],
    client_request_id: clientRequestId || `it-${process.pid}-${Date.now()}-${requestCounter}`
  };
}

async function submitReport(token, body) {
  return request('POST', '/api/production-temp', { token, body });
}

module.exports = { applyMigration, enabled, skipReason, start, stop, request, createUser, loginWorker, loginManagement, vnDate, manualReportBody, submitReport };
