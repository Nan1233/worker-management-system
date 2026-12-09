#!/usr/bin/env node
'use strict';

/**
 * Create an isolated, repeatable KTC TEST dataset.
 * Run from backend/:
 *   node scripts/seedTestData.js --dry-run
 *   node scripts/seedTestData.js --apply
 * Refuses non-test DBs and refuses if users/workers/reports already exist.
 * Never truncates or deletes data.
 */
require('dotenv').config();
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const crypto = require('node:crypto');

const cfg = {
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 4000),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectTimeout: 15000,
  ssl: process.env.DB_SSL === 'false' ? undefined : { minVersion: 'TLSv1.2' },
};
const apply = process.argv.includes('--apply');
const dryRun = process.argv.includes('--dry-run') || !apply;
if (apply && process.argv.includes('--dry-run')) throw new Error('Chọn --dry-run hoặc --apply.');
if (!cfg.host || !cfg.user || !cfg.password || !cfg.database) throw new Error('Thiếu DB_HOST/DB_USER/DB_PASSWORD/DB_NAME.');
if (!/(^|[_-])(test|staging|stage|dev)([_-]|$)/i.test(cfg.database)) {
  throw new Error('Từ chối chạy: DB_NAME không nhận diện là database TEST/staging/dev.');
}

const roles = [
  { username: 'ktc.test.admin', fullName: 'KTC Test Admin', role: 'admin' },
  { username: 'ktc.test.manager', fullName: 'KTC Test Manager', role: 'manager' },
  { username: 'ktc.test.lead', fullName: 'KTC Test Lead', role: 'lead' },
];
const workerDefs = [
  ['9101', 'GC'], ['9102', 'MAI'], ['9103', 'DO'],
  ['9104', 'K1'], ['9105', 'K2'], ['9106', 'XLBV'],
  ['9107', 'EP'], ['9108', 'CAN'], ['9109', 'SX3'],
];
const makePassword = () => crypto.randomBytes(18).toString('base64url') + 'Aa1!';
const password = process.env.KTC_TEST_SEED_PASSWORD || makePassword();

async function count(conn, table) {
  const allowed = new Set(['users', 'workers', 'production_reports_temp', 'production_reports']);
  if (!allowed.has(table)) throw new Error('Invalid table');
  const [rows] = await conn.query('SELECT COUNT(*) AS n FROM ' + table);
  return Number(rows[0].n);
}
async function countTables(conn) {
  const [rows] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE'");
  return Number(rows[0].n);
}

async function main() {
  const conn = await mysql.createConnection(cfg);
  let committed = false;
  try {
    const [identity] = await conn.query('SELECT DATABASE() AS db_name');
    if (identity[0].db_name !== cfg.database) throw new Error('Database thực tế không khớp DB_NAME.');
    const tableCount = await countTables(conn);
    if (tableCount < 50) throw new Error('Chưa có đủ schema baseline (mong đợi ít nhất 50 bảng).');

    const existing = {
      users: await count(conn, 'users'),
      workers: await count(conn, 'workers'),
      pending: await count(conn, 'production_reports_temp'),
      approved: await count(conn, 'production_reports'),
    };
    if (Object.values(existing).some((n) => n !== 0)) {
      throw new Error('DB không còn trống ở users/workers/reports; không ghi đè. Số hiện tại: ' + JSON.stringify(existing));
    }

    const [processes] = await conn.query("SELECT id, process_code, process_name FROM processes WHERE status='active' ORDER BY id");
    if (processes.length !== 9) throw new Error('Mong đợi 9 công đoạn active; thực tế: ' + processes.length);
    const processByCode = new Map(processes.map((p) => [p.process_code, p]));
    for (const [, code] of workerDefs) if (!processByCode.has(code)) throw new Error('Thiếu công đoạn ' + code);

    const [machines] = await conn.query("SELECT id, process_id, machine_code FROM machines WHERE status='active' ORDER BY process_id, id");
    const [standards] = await conn.query("SELECT id, process_id, product_code, standard_output FROM product_standards WHERE status='active' ORDER BY process_id, id");
    const machineByProcess = new Map();
    for (const m of machines) if (!machineByProcess.has(Number(m.process_id))) machineByProcess.set(Number(m.process_id), m);
    const standardByProcess = new Map();
    for (const s of standards) if (!standardByProcess.has(Number(s.process_id))) standardByProcess.set(Number(s.process_id), s);
    for (const p of processes) {
      if (!machineByProcess.has(Number(p.id))) throw new Error('Công đoạn ' + p.process_code + ' chưa có máy active.');
      if (!standardByProcess.has(Number(p.id))) throw new Error('Công đoạn ' + p.process_code + ' chưa có định mức active.');
    }

    const plan = {
      database: cfg.database,
      processCount: processes.length,
      users: roles.length + workerDefs.length,
      workers: workerDefs.length,
      workerProcessAssignments: workerDefs.length,
      managerProcessAssignments: processes.length,
      pendingReports: processes.length,
      approvedReports: processes.length,
      passwordSource: process.env.KTC_TEST_SEED_PASSWORD ? 'KTC_TEST_SEED_PASSWORD' : 'generated-once',
      mode: apply ? 'APPLY' : 'DRY_RUN',
    };
    console.log(JSON.stringify(plan, null, 2));
    if (dryRun) {
      console.log('DRY RUN: không có dữ liệu nào được ghi.');
      return;
    }

    await conn.beginTransaction();
    const hash = await bcrypt.hash(password, 10);
    const userIds = {};
    for (const u of roles) {
      const [result] = await conn.query(
        'INSERT INTO users (username,password,full_name,role,status) VALUES (?,?,?,?,?)',
        [u.username, hash, u.fullName, u.role, 'active']
      );
      userIds[u.role] = Number(result.insertId);
    }
    for (const [code] of workerDefs) {
      const username = 'ktc.worker.' + code;
      const [result] = await conn.query(
        'INSERT INTO users (username,password,full_name,role,status) VALUES (?,?,?,?,?)',
        [username, hash, 'Công nhân TEST ' + code, 'worker', 'active']
      );
      userIds['worker.' + code] = Number(result.insertId);
    }

    const workerIds = {};
    for (const [workerCode, processCode] of workerDefs) {
      const userId = userIds['worker.' + workerCode];
      const [result] = await conn.query(
        'INSERT INTO workers (user_id,worker_code,department,position,training_percent,status) VALUES (?,?,?,?,?,?)',
        [userId, workerCode, 'Sản xuất TEST', 'Công nhân', 100, 'active']
      );
      const workerId = Number(result.insertId);
      workerIds[processCode] = workerId;
      await conn.query('INSERT INTO worker_processes (worker_id,process_id) VALUES (?,?)', [workerId, processByCode.get(processCode).id]);
    }

    for (const p of processes) {
      await conn.query('INSERT INTO manager_processes (manager_id,process_id) VALUES (?,?)', [userIds.manager, p.id]);
    }

    let pendingCount = 0;
    let approvedCount = 0;
    for (const p of processes) {
      const workerId = workerIds[p.process_code];
      const machine = machineByProcess.get(Number(p.id));
      const standard = standardByProcess.get(Number(p.id));
      const output = Math.max(1, Number(standard.standard_output) || 100);
      const actual = Math.max(1, Math.round(output * 7.5));
      const workerCode = workerDefs.find((x) => x[1] === p.process_code)[0];
      const workerUserId = userIds['worker.' + workerCode];

      await conn.query(
        "INSERT INTO production_reports_temp " +
        "(worker_id,process_id,work_date,entry_date,shift,operation_type,operation_mode,machine_no,product_name," +
        "total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,actual_output," +
        "tt_ok,tt_ng,note,extra_data,status,updated_by) " +
        "VALUES (?,?,DATE_SUB(CURDATE(),INTERVAL 1 DAY),DATE_SUB(CURDATE(),INTERVAL 1 DAY),'A'," +
        "'production','machine',?,?,8,7.5,0.5,?,100,?,?,2,?," +
        "JSON_OBJECT('test_data',true,'dataset','KTC_TEST_BASELINE','process_code',?),'pending',?)",
        [workerId, p.id, machine.machine_code, standard.product_code, output, actual, actual - 2,
         'Báo cáo TEST chờ duyệt - ' + p.process_code, p.process_code, workerUserId]
      );
      pendingCount += 1;

      await conn.query(
        "INSERT INTO production_reports " +
        "(worker_id,process_id,work_date,entry_date,shift,operation_type,operation_mode,machine_no,product_name," +
        "total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,actual_output," +
        "tt_ok,tt_ng,note,extra_data,status,reviewed_by,updated_by,approved_at) " +
        "VALUES (?,?,DATE_SUB(CURDATE(),INTERVAL 2 DAY),DATE_SUB(CURDATE(),INTERVAL 2 DAY),'B'," +
        "'production','machine',?,?,8,7.5,0.5,?,100,?,?,1,?," +
        "JSON_OBJECT('test_data',true,'dataset','KTC_TEST_BASELINE','process_code',?),'approved',?,?,NOW())",
        [workerId, p.id, machine.machine_code, standard.product_code, output, actual, actual - 1,
         'Báo cáo TEST đã duyệt - ' + p.process_code, p.process_code, userIds.manager, userIds.manager]
      );
      approvedCount += 1;
    }

    await conn.commit();
    committed = true;
    console.log(JSON.stringify({
      result: 'SUCCESS',
      database: cfg.database,
      usersCreated: Object.keys(userIds).length,
      workersCreated: workerDefs.length,
      pendingReportsCreated: pendingCount,
      approvedReportsCreated: approvedCount,
      usernames: [
        ...roles.map((u) => u.username),
        ...workerDefs.map(([code]) => 'ktc.worker.' + code),
      ],
      sharedTestPassword: password,
      note: 'Chỉ dùng trong TEST. Hãy đổi mật khẩu sau khi đăng nhập.',
    }, null, 2));
  } catch (error) {
    if (!committed) await conn.rollback().catch(() => {});
    throw error;
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error('[KTC TEST SEED] ' + error.message);
  process.exitCode = 1;
});
