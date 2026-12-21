'use strict';

const SEED_KEY = 'ktc-web-test-sample-week-v1';
const PROCESS_FIXTURES = [
  ['GC', 'Cắt/Lồng'], ['MAI', 'Mài'], ['DO', 'Đo'], ['K1', 'Kiểm 1'],
  ['K2', 'Kiểm 2'], ['XLBV', 'Xử lý bavia'], ['EP', 'Ép'], ['CAN', 'Cán'],
  ['SX3', 'Sản xuất 3'], ['CVK', 'Công việc khác'],
];
const WORKER_FIXTURES = [
  ['T9001', 'Công nhân TEST 01'], ['T9002', 'Công nhân TEST 02'],
  ['T9003', 'Công nhân TEST 03'], ['T9004', 'Công nhân TEST 04'],
];

function assertTestOnly(env = process.env) {
  if (String(env.KTC_TEST_AUTO_SEED || '').trim() !== 'true') return false;
  if (String(env.KTC_ENVIRONMENT || '').trim().toLowerCase() !== 'test') {
    throw new Error('KTC_TEST_AUTO_SEED is permitted only in the TEST environment');
  }
  if (String(env.DB_NAME || '').trim() !== 'worker_management_test') {
    throw new Error('KTC_TEST_AUTO_SEED refused a non-TEST database');
  }
  return true;
}

function isoDateDaysAgo(days, now = new Date()) {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

async function queryOne(connection, sql, params = []) {
  const [rows] = await connection.query(sql, params);
  return Array.isArray(rows) ? rows[0] : null;
}

async function insertUser(connection, username, fullName, role, status) {
  await connection.execute(
    `INSERT INTO users (username,password,full_name,role,status)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE full_name=VALUES(full_name)`,
    [username, '!TEST_AUTO_SEED_LOGIN_DISABLED!', fullName, role, status],
  );
  const row = await queryOne(connection, 'SELECT id FROM users WHERE username=? LIMIT 1', [username]);
  if (!row?.id) throw new Error(`Unable to resolve seeded user ${username}`);
  return row.id;
}

async function applySeed(connection, now = new Date()) {
  await connection.beginTransaction();
  try {
    const [claim] = await connection.execute(
      `INSERT IGNORE INTO master_seed_runs (seed_key,source_file,source_sha256,summary_json)
       VALUES (?, 'testWebAutoSeedService.cjs', REPEAT('0',64), JSON_OBJECT('state','running'))`,
      [SEED_KEY],
    );
    if (Number(claim?.affectedRows || 0) === 0) {
      await connection.rollback();
      return { applied: false, reason: 'already-applied', seedKey: SEED_KEY };
    }

    for (const [code, name] of PROCESS_FIXTURES) {
      await connection.execute(
        `INSERT INTO processes (process_code,process_name,description,status)
         VALUES (?, ?, 'Dữ liệu mẫu Web TEST', 'active')
         ON DUPLICATE KEY UPDATE process_name=VALUES(process_name)`,
        [code, name],
      );
    }
    const [processRows] = await connection.query(
      `SELECT id,process_code FROM processes WHERE process_code IN (${PROCESS_FIXTURES.map(() => '?').join(',')})`,
      PROCESS_FIXTURES.map(([code]) => code),
    );
    const processIds = new Map((processRows || []).map((row) => [String(row.process_code), row.id]));
    if (processIds.size !== PROCESS_FIXTURES.length) throw new Error('Not all TEST processes could be resolved');

    const managerId = await insertUser(connection, 'test.seed.manager', 'Quản lý dữ liệu mẫu TEST', 'manager', 'inactive');
    const workerIds = [];
    for (const [code, name] of WORKER_FIXTURES) {
      const userId = await insertUser(connection, `test.seed.${code.toLowerCase()}`, name, 'worker', 'active');
      await connection.execute(
        `INSERT INTO workers (user_id,worker_code,department,position,training_percent,status)
         VALUES (?, ?, 'Sản xuất TEST', 'Công nhân TEST', 100, 'active')
         ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),status='active'`,
        [userId, code],
      );
      const worker = await queryOne(connection, 'SELECT id FROM workers WHERE worker_code=? LIMIT 1', [code]);
      if (!worker?.id) throw new Error(`Unable to resolve seeded worker ${code}`);
      workerIds.push(worker.id);
    }

    const reportProcesses = ['GC', 'MAI', 'DO', 'K1'];
    for (const processId of processIds.values()) {
      await connection.execute('INSERT IGNORE INTO manager_processes (manager_id,process_id) VALUES (?,?)', [managerId, processId]);
    }
    for (let index = 0; index < workerIds.length; index += 1) {
      const processId = processIds.get(reportProcesses[index]);
      await connection.execute('INSERT IGNORE INTO worker_processes (worker_id,process_id) VALUES (?,?)', [workerIds[index], processId]);
      for (let day = 6; day >= 0; day -= 1) {
        const workDate = isoDateDaysAgo(day, now);
        const output = 780 + (index * 40) + ((6 - day) * 15);
        await connection.execute(
          `INSERT INTO production_reports
           (worker_id,process_id,work_date,entry_date,shift,operation_type,product_name,
            total_time,actual_time,deduction_time,standard_output,training_percent_snapshot,
            actual_output,tt_ok,tt_ng,note,status,reviewed_by,approved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 8, 7.5, 0.5, 120, 100, ?, ?, ?, ?, 'approved', ?, ?)`,
          [
            workerIds[index], processId, workDate, workDate, index % 2 === 0 ? 'A' : 'B',
            'Sản xuất mẫu', `TEST-${reportProcesses[index]}-01`, output, output - 3, 3,
            `${SEED_KEY}:${workDate}:${WORKER_FIXTURES[index][0]}`, managerId, `${workDate} 17:00:00`,
          ],
        );
      }
    }

    const summary = { processes: PROCESS_FIXTURES.length, managers: 1, workers: WORKER_FIXTURES.length, reports: 28 };
    await connection.execute(
      `UPDATE master_seed_runs SET summary_json=?,updated_at=CURRENT_TIMESTAMP WHERE seed_key=?`,
      [JSON.stringify(summary), SEED_KEY],
    );
    await connection.commit();
    return { applied: true, seedKey: SEED_KEY, ...summary };
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

async function ensureTestWebSeed(db, env = process.env, now = new Date()) {
  if (!assertTestOnly(env)) return { applied: false, reason: 'disabled', seedKey: SEED_KEY };
  const connection = await db.promise().getConnection();
  try {
    return await applySeed(connection, now);
  } finally {
    await connection.release();
  }
}

module.exports = { SEED_KEY, PROCESS_FIXTURES, WORKER_FIXTURES, assertTestOnly, isoDateDaysAgo, applySeed, ensureTestWebSeed };
