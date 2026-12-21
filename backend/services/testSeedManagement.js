'use strict';
const bcrypt = require('bcrypt');
const { runTestSeedTransaction } = require('./testSeedTransaction');
const { PROCESS_CODES, MANAGEMENT_ACCOUNTS } = require('./testSeedManagementFixture');

const SEED_KEY = 'ktc-test-management-v1';
function safeId(value) {
  const id = typeof value === 'string' && /^[1-9][0-9]*$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('TEST_SEED_MANAGEMENT_INVALID_ID');
  return id;
}

// No startup side effects. Pass db.promise() or compatible promise pool.
async function seedTestManagement(pool, env = process.env, lease = null) {
  return runTestSeedTransaction(pool, SEED_KEY, async (connection) => {
    const password = env.KTC_TEST_SEED_MANAGEMENT_PASSWORD;
    if (typeof password !== 'string' || password.trim() !== password ||
        password.length < 12 || Buffer.byteLength(password, 'utf8') > 72 ||
        !password.trim() || password.includes('\0')) {
      throw new Error('TEST_SEED_MANAGEMENT_PASSWORD_INVALID');
    }
    const placeholders = values => values.map(() => '?').join(',');
    const [processes] = await connection.query(
      'SELECT id, process_code FROM processes WHERE status = ? AND process_code IN (' +
      placeholders(PROCESS_CODES) + ') FOR UPDATE', ['active', ...PROCESS_CODES]
    );
    const ids = new Map();
    const seenIds = new Set();
    for (const row of processes) {
      const id = safeId(row.id);
      if (!PROCESS_CODES.includes(row.process_code) || ids.has(row.process_code) || seenIds.has(id)) {
        throw new Error('TEST_SEED_MANAGEMENT_PROCESS_DUPLICATE');
      }
      ids.set(row.process_code, id);
      seenIds.add(id);
    }
    if (ids.size !== PROCESS_CODES.length) throw new Error('TEST_SEED_MANAGEMENT_PROCESS_MISSING');

    const usernames = MANAGEMENT_ACCOUNTS.map(account => account.username);
    const [users] = await connection.query(
      'SELECT id FROM users WHERE username IN (' + placeholders(usernames) + ')', usernames
    );
    const [workers] = await connection.query(
      'SELECT id FROM workers WHERE worker_code IN (' + placeholders(usernames) + ')', usernames
    );
    if (users.length || workers.length) throw new Error('TEST_SEED_MANAGEMENT_IDENTITY_CONFLICT');

    let assignments = 0;
    for (const account of MANAGEMENT_ACCOUNTS) {
      const hash = await bcrypt.hash(password, 10);
      const [user] = await connection.query(
        'INSERT INTO users (username,password,full_name,role,status) VALUES (?,?,?,?,?)',
        [account.username, hash, account.full_name, account.role, account.status]
      );
      const userId = safeId(user.insertId);
      if (user.affectedRows !== 1) throw new Error('TEST_SEED_MANAGEMENT_USER_INSERT_FAILED');
      for (const code of account.process_codes) {
        const [assignment] = await connection.query(
          'INSERT INTO manager_processes (manager_id,process_id) VALUES (?,?)',
          [userId, safeId(ids.get(code))]
        );
        if (assignment.affectedRows !== 1) throw new Error('TEST_SEED_MANAGEMENT_ASSIGNMENT_FAILED');
        assignments++;
      }
    }
    if (assignments !== 20) throw new Error('TEST_SEED_MANAGEMENT_ASSIGNMENT_COUNT');
  }, env, lease);
}

module.exports = { seedTestManagement, SEED_KEY };
