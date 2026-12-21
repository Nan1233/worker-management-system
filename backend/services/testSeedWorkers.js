'use strict';
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { runTestSeedTransaction } = require('./testSeedTransaction');

const SEED_KEY = 'ktc-test-workers-v1';
const WORKER_CODES = Object.freeze(Array.from({ length: 30 }, (_, i) => String(9701 + i)));

// Pass db.promise() (or a compatible promise pool). No startup side effects.
async function seedTestWorkers(pool, env = process.env, lease = null) {
  return runTestSeedTransaction(pool, SEED_KEY, async (connection) => {
    // Reject collisions with either login names or employee codes.
    // Worker login resolves both namespaces, including existing management users.
    const placeholders = WORKER_CODES.map(() => '?').join(',');
    const [users] = await connection.query(
      'SELECT id FROM users WHERE username IN (' + placeholders + ')',
      WORKER_CODES
    );
    const [workers] = await connection.query(
      'SELECT id FROM workers WHERE worker_code IN (' + placeholders + ')',
      WORKER_CODES
    );
    if (users.length || workers.length) throw new Error('TEST_SEED_WORKER_IDENTITY_CONFLICT');

    for (const code of WORKER_CODES) {
      const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
      const [user] = await connection.query(
        'INSERT INTO users (username,password,full_name,role,status) VALUES (?,?,?,?,?)',
        [code, passwordHash, 'Công nhân TEST ' + code, 'worker', 'active']
      );
      if (!Number.isSafeInteger(user.insertId) || user.insertId <= 0 || user.affectedRows !== 1) throw new Error('TEST_SEED_USER_INSERT_FAILED');
      const [worker] = await connection.query(
        'INSERT INTO workers (user_id,worker_code,phone,department,position,training_percent,status) VALUES (?,?,?,?,?,?,?)',
        [user.insertId, code, null, 'Sản xuất', 'Công nhân', 100, 'active']
      );
      if (worker.affectedRows !== 1) throw new Error('TEST_SEED_WORKER_INSERT_FAILED');
    }
  }, env, lease);
}

module.exports = { seedTestWorkers, WORKER_CODES, SEED_KEY };
