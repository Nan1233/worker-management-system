'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getCanonicalSchema,
} = require('../services/canonicalSchemaContractService');
const {
  verifyDatabaseSchema,
} = require('../services/databaseSchemaService');

function mockExecutor({ missingTable } = {}) {
  const canonical = getCanonicalSchema();
  const tableRows = [
    ...Object.keys(canonical.tables).filter(table => table !== missingTable).map((TABLE_NAME) => ({ TABLE_NAME })),
    { TABLE_NAME: 'legacy_migrations' },
  ];

  return {
    async query(sql, params = []) {
      const normalized = String(sql).toLowerCase();

      if (normalized.includes('select database()')) {
        return [[{ db_name: 'worker_management' }]];
      }

      if (normalized.includes('from information_schema.tables')) {
        return [tableRows];
      }

      if (normalized.includes('from information_schema.columns')) {
        const table = String(params[1] || '').toLowerCase();
        const contract = canonical.tables[table];
        assert.ok(contract, `Unexpected table lookup: ${table}`);

        const rows = Object.values(contract.columns).map((column) => ({
          COLUMN_NAME: column.name,
          COLUMN_TYPE: column.type,
          IS_NULLABLE: column.nullable ? 'YES' : 'NO',
          COLUMN_DEFAULT: column.default,
          EXTRA: column.extra.replace('on_update_current_timestamp', 'on update CURRENT_TIMESTAMP'),
        }));

        if (table === 'users') {
          rows.push({
            COLUMN_NAME: 'legacy_migration_marker',
            COLUMN_TYPE: 'varchar(64)',
            IS_NULLABLE: 'YES',
            COLUMN_DEFAULT: null,
            EXTRA: '',
          });
        }

        return [rows];
      }

      if (normalized.includes('from information_schema.statistics')) {
        const table = String(params[1] || '').toLowerCase();
        const contract = canonical.tables[table];
        assert.ok(contract, `Unexpected index lookup: ${table}`);

        const rows = [];
        for (const index of Object.values(contract.indexes)) {
          index.columns.forEach((COLUMN_NAME, indexPosition) => {
            rows.push({
              INDEX_NAME: index.name,
              NON_UNIQUE: index.unique ? 0 : 1,
              SEQ_IN_INDEX: indexPosition + 1,
              COLUMN_NAME,
            });
          });
        }

        if (table === 'users') {
          rows.push({
            INDEX_NAME: 'idx_legacy_migration_marker',
            NON_UNIQUE: 1,
            SEQ_IN_INDEX: 1,
            COLUMN_NAME: 'legacy_migration_marker',
          });
        }

        return [rows];
      }

      throw new Error(`Unexpected schema query: ${sql}`);
    },
  };
}

test('Cloudflare Worker readiness fails closed when SELECT DATABASE() returns MAIN', async () => {
  const previousWorker = globalThis.__KTC_CLOUDFLARE_WORKER;
  const previousDbName = process.env.DB_NAME;
  globalThis.__KTC_CLOUDFLARE_WORKER = true;
  process.env.DB_NAME = 'worker_management_test';
  try {
    const executor = {
      async query(sql) {
        assert.match(String(sql), /SELECT DATABASE\(\)/i);
        return [[{ db_name: 'worker_management' }]];
      },
    };
    const result = await verifyDatabaseSchema({ executor });
    assert.equal(result.ready, false);
    assert.equal(result.status, 'DATABASE_UNAVAILABLE');
    assert.equal(result.reason, 'DATABASE_IDENTITY_MISMATCH');
  } finally {
    if (previousWorker === undefined) delete globalThis.__KTC_CLOUDFLARE_WORKER;
    else globalThis.__KTC_CLOUDFLARE_WORKER = previousWorker;
    if (previousDbName === undefined) delete process.env.DB_NAME;
    else process.env.DB_NAME = previousDbName;
  }
});

test('legacy migration-era extras do not block canonical runtime readiness', async () => {
  const result = await verifyDatabaseSchema({ executor: mockExecutor() });

  assert.equal(result.ready, true);
  assert.equal(result.status, 'READY');
  assert.ok(result.extraTables.includes('legacy_migrations'));
  assert.ok(result.extraColumns.includes('users.legacy_migration_marker'));
  assert.ok(result.extraIndexes.includes('users.idx_legacy_migration_marker'));
  assert.equal(result.missingTables.length, 0);
  assert.equal(result.missingColumns.length, 0);
  assert.equal(result.invalidColumns.length, 0);
  assert.equal(result.missingIndexes.length, 0);
  assert.equal(result.invalidIndexes.length, 0);
});

test('post-060 readiness accepts retired alias absence but rejects missing required table', async () => {
 const ready = await verifyDatabaseSchema({ executor: mockExecutor(), startupOnly: true });
 assert.equal(ready.ready, true);
 assert.deepEqual(ready.missingTables, []);
 const broken = await verifyDatabaseSchema({ executor: mockExecutor({missingTable:'product_standards'}), startupOnly: true });
 assert.equal(broken.ready, false);
 assert.equal(broken.status, 'DATABASE_CONTRACT_INVALID');
 assert.deepEqual(broken.missingTables, ['product_standards']);
});
