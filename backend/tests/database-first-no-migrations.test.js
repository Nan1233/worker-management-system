const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backend = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(backend, rel), 'utf8');

test('database-first setup may retain historical SQL files but has no migration runner scripts', () => {
  // Historical/manual SQL is retained for auditability; runtime and build must not execute it.
  const migrationsDir = path.join(backend, 'migrations');
  if (fs.existsSync(migrationsDir)) {
    // Archived migrations include a historical JSON manifest for reference.
    // Neither SQL files nor the manifest can execute as part of npm start/build.
    const entries = fs.readdirSync(migrationsDir);
    assert.ok(entries.every((name) => name.endsWith('.sql') || name === 'manifest.json'), 'migration directory contains only SQL archives and their historical manifest');
    if (entries.includes('manifest.json')) {
      const manifest = JSON.parse(fs.readFileSync(path.join(migrationsDir, 'manifest.json'), 'utf8'));
      assert.ok(Array.isArray(manifest.migrations), 'archived manifest remains valid JSON');
    }
  }
  for (const file of [
    'scripts/runPendingMigrations.js',
    'scripts/runBuildMigrations.js',
    'scripts/verifyMigrationInventory.js',
    'scripts/printMigrationStatus.js',
  ]) {
    assert.equal(fs.existsSync(path.join(backend, file)), false, file);
  }
});

test('backend package exposes no migration commands or migration-gated verify step', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const [name, command] of Object.entries(pkg.scripts || {})) {
    assert.doesNotMatch(String(name) + ' ' + String(command), /migration|db:migrate/i);
  }
  assert.equal(pkg.scripts.verify, 'npm run check && npm test');
});

test('Cloudflare Worker has no migration status endpoint or migration manifest lookup', () => {
  const worker = read('cloudflare-worker.js');
  assert.doesNotMatch(worker, /handleMigrationStatus|expectedMigrationManifest|schema_migrations|health\/migrations|migration_enabled/);
});

test('Worker config has no migration-specific runtime variables', () => {
  const config = read('wrangler.jsonc');
  assert.doesNotMatch(config, /KTC_MIGRATION_/);
  if (config.includes('KTC_RUN_BUILD_DB_MIGRATIONS')) assert.match(config, /"KTC_RUN_BUILD_DB_MIGRATIONS"\s*:\s*"false"/);
});

test('historical manifest is distinct from operator-only maintenance SQL', () => {
  const manifest = JSON.parse(read('migrations/manifest.json'));
  assert.ok(Array.isArray(manifest.migrations));
  const manual = ['060_remove_product_aliases.sql', '067_manual_idempotency_lookup_indexes.sql'];
  for (const name of manual) {
    assert.ok(!manifest.migrations.includes(name), name + ' is not historical inventory');
    assert.ok(read('migrations/' + name).trim().length > 0);
  }
  assert.match(read('migrations/' + manual[0]), /back up the database/i);
  assert.match(read('migrations/' + manual[1]), /MANUAL ONLY/);
  assert.match(read('services/canonicalSchemaContractService.js'), /KTC_FULL_DATABASE_CANONICAL_20260817\.sql/);
});

test('runtime and build entry points do not reference archived or manual SQL', () => {
  const forbidden = /(?:migrations[\\/]|060_remove_product_aliases|067_manual_idempotency_lookup_indexes|runPendingMigrations|runBuildMigrations)/i;
  for (const file of ['server.js', 'worker.js', 'cloudflare-worker.js', 'package.json', 'wrangler.jsonc']) {
    assert.doesNotMatch(read(file), forbidden, file);
  }
  const pkg = JSON.parse(read('package.json'));
  for (const [name, command] of Object.entries(pkg.scripts || {})) {
    assert.doesNotMatch(command, forbidden, name);
  }
});

test('schema verification fails closed on missing schema and issues read-only metadata queries only', async () => {
  const { verifyDatabaseSchema, SCHEMA_STATUS } = require('../services/databaseSchemaService');
  const statements = [];
  const executor = {
    async query(sql) {
      statements.push(String(sql).trim());
      if (/^SELECT DATABASE\(\)/i.test(String(sql).trim())) return [[{ db_name: 'isolated_fixture' }]];
      if (/FROM information_schema\.tables/i.test(sql)) return [[]];
      throw new Error('Unexpected query in isolated schema verification: ' + sql);
    },
  };
  const result = await verifyDatabaseSchema({ executor, strict: true });
  assert.equal(result.ready, false);
  assert.equal(result.status, SCHEMA_STATUS.CONTRACT_INVALID);
  assert.ok(result.missingTables.length > 0);
  assert.ok(statements.length >= 2);
  assert.ok(statements.every((sql) => /^SELECT\b/i.test(sql)), 'schema verifier must not issue DDL or DML');
});

test('canonical schema contract is readable and internally consistent without a database', () => {
  const { getCanonicalSchema, CONTRACT_VERSION } = require('../services/canonicalSchemaContractService');
  const schema = getCanonicalSchema();
  assert.equal(schema.version, CONTRACT_VERSION);
  assert.ok(schema.tables && Object.keys(schema.tables).length >= 50);
  for (const [tableName, table] of Object.entries(schema.tables)) {
    assert.ok(Object.keys(table.columns).length > 0, tableName + ' has columns');
    for (const [indexName, index] of Object.entries(table.indexes)) {
      assert.ok(index.columns.length > 0, tableName + '.' + indexName + ' has index columns');
      for (const column of index.columns) assert.ok(table.columns[column], tableName + '.' + indexName + ' references ' + column);
    }
  }
});
