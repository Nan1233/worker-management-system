'use strict';
// Source-only mock regression for the manual TEST GC migration. No database required.
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareTestGcWorkType } = require('../scripts/prepareTestGcWorkType');

const env = Object.freeze({
  KTC_ENVIRONMENT: 'test', KTC_TEST_SEED_ENABLED: 'true',
  KTC_TEST_SEED_DATABASE: 'worker_management_test', DB_NAME: 'worker_management_test',
  KTC_TEST_GC_MAPPING_APPROVED: 'true',
  KTC_TEST_GC_APPROVED_MAPPING_JSON: JSON.stringify([
    { id: 1, machine_name: 'Máy cắt số 1', gc_work_type: 'CUT' }
  ])
});
const validColumn = () => ({ COLUMN_TYPE: 'varchar(10)', IS_NULLABLE: 'YES', COLUMN_DEFAULT: null });
const baseColumns = [
  ['machines','id'], ['machines','process_id'], ['machines','machine_name'],
  ['processes','id'], ['processes','process_code']
].map(([TABLE_NAME,COLUMN_NAME]) => ({ TABLE_NAME, COLUMN_NAME }));

function fixture(options = {}) {
  const state = {
    queries: [], ddl: 0, updates: 0, begins: 0, commits: 0, rollbacks: 0, releases: 0,
    column: options.column === undefined ? validColumn() : options.column,
    existing: options.existing ?? null,
    candidates: options.candidates ?? [{ id: 1, machine_name: 'Máy cắt số 1' }]
  };
  const connection = {
    async query(sql, params) {
      state.queries.push({ sql, params });
      if (sql === 'SELECT DATABASE() AS db_name') return [[{ db_name: options.database ?? 'worker_management_test' }]];
      if (sql.includes('FROM information_schema.TABLES')) return [options.tables || [{ TABLE_NAME:'machines' }, { TABLE_NAME:'processes' }]];
      if (sql.includes('FROM information_schema.COLUMNS') && sql.includes("COLUMN_NAME IN")) return [options.columns || baseColumns];
      if (sql.includes('FROM information_schema.COLUMNS') && sql.includes("COLUMN_NAME='gc_work_type'")) return [state.column ? [state.column] : []];
      if (sql.startsWith('SELECT COUNT(*) AS total')) return [[{ total: options.invalidCount ?? 0 }]];
      if (sql.includes('AND m.gc_work_type IS NOT NULL')) return [options.conflicts || []];
      if (sql.includes('ORDER BY m.id FOR UPDATE')) return [options.locked || state.candidates.map(x => ({
        ...x, gc_work_type: state.existing, process_code:'GC'
      }))];
      if (sql.includes('ORDER BY m.id')) return [state.candidates];
      if (sql.startsWith('ALTER TABLE')) {
        assert.equal(sql, 'ALTER TABLE machines ADD COLUMN gc_work_type VARCHAR(10) NULL');
        state.ddl++;
        if (options.ddlError) throw options.ddlError;
        state.column = options.columnAfterDdl === undefined ? validColumn() : options.columnAfterDdl;
        return [{ affectedRows: 0 }];
      }
      if (sql.startsWith('UPDATE machines')) {
        assert.match(sql, /WHERE m\.id=\? AND m\.machine_name=\? AND UPPER\(TRIM\(p\.process_code\)\)='GC' AND m\.gc_work_type IS NULL/);
        assert.deepEqual(params, ['CUT', 1, 'Máy cắt số 1']);
        assert.equal(state.begins, 1, 'UPDATE must run after beginTransaction');
        state.updates++;
        if (options.updateError) throw options.updateError;
        return [{ affectedRows: options.affectedRows ?? (state.existing == null ? 1 : 0) }];
      }
      throw new Error('Unexpected SQL in mock: ' + sql);
    },
    async beginTransaction() { state.begins++; },
    async commit() { state.commits++; if (options.commitError) throw options.commitError; },
    async rollback() { state.rollbacks++; if (options.rollbackError) throw options.rollbackError; },
    async release() { state.releases++; }
  };
  return { state, pool: { async getConnection() { return connection; } } };
}
async function rejected(options, environment, code) {
  const { state, pool } = fixture(options);
  await assert.rejects(prepareTestGcWorkType(pool, environment), { message: code });
  assert.equal(state.releases, 1);
  return state;
}
test('rejects MAIN environment before any DDL or DML', async () => {
  const s = await rejected({}, { ...env, KTC_ENVIRONMENT:'main' }, 'TEST_SEED_DISABLED');
  assert.equal(s.queries.length, 0); assert.equal(s.ddl, 0); assert.equal(s.updates, 0);
});
test('rejects MAIN database configuration without querying', async () => {
  const s = await rejected({}, { ...env, DB_NAME:'worker_management' }, 'TEST_SEED_DATABASE_NOT_ALLOWED');
  assert.equal(s.queries.length, 0);
});
test('rejects runtime database mismatch without writes', async () => {
  const s = await rejected({ database:'worker_management' }, env, 'TEST_SEED_DATABASE_MISMATCH');
  assert.equal(s.ddl, 0); assert.equal(s.updates, 0);
});
test('rejects Cloudflare Worker before any query', async () => {
  const s = await rejected({}, { ...env, KTC_CLOUDFLARE_WORKER:'true' }, 'TEST_GC_MIGRATION_WORKER_FORBIDDEN');
  assert.equal(s.queries.length, 0);
});
test('rejects missing required table and column', async () => {
  const a = await rejected({ tables:[{ TABLE_NAME:'machines' }] }, env, 'TEST_GC_MIGRATION_BASE_TABLE_MISSING');
  const b = await rejected({ columns:baseColumns.slice(1) }, env, 'TEST_GC_MIGRATION_BASE_COLUMN_MISSING');
  assert.equal(a.ddl+b.ddl, 0);
});
test('rejects incompatible gc_work_type schema before mutation', async () => {
  const s = await rejected({ column:{ COLUMN_TYPE:'enum(\'CUT\',\'LONG\')', IS_NULLABLE:'NO', COLUMN_DEFAULT:'CUT' } }, env, 'TEST_GC_MIGRATION_COLUMN_INCOMPATIBLE');
  assert.equal(s.ddl, 0); assert.equal(s.updates, 0);
});
test('requires explicit Owner approval and exact mapping', async () => {
  const a = await rejected({}, { ...env, KTC_TEST_GC_MAPPING_APPROVED:'false' }, 'TEST_GC_MIGRATION_MAPPING_APPROVAL_REQUIRED');
  const b = await rejected({}, { ...env, KTC_TEST_GC_APPROVED_MAPPING_JSON:'[]' }, 'TEST_GC_MIGRATION_MAPPING_MISMATCH');
  const c = await rejected({}, { ...env, KTC_TEST_GC_APPROVED_MAPPING_JSON:'{' }, 'TEST_GC_MIGRATION_MAPPING_INVALID_JSON');
  assert.equal(a.updates+b.updates+c.updates, 0);
  assert.equal(a.ddl+b.ddl+c.ddl, 0);
});
test('rejects existing conflicting mapping before writes', async () => {
  const s = await rejected({ conflicts:[{ id:1,machine_name:'Máy cắt số 1',gc_work_type:'LONG' }] }, env, 'TEST_GC_MIGRATION_EXISTING_MAPPING_CONFLICT');
  assert.equal(s.ddl, 0); assert.equal(s.updates, 0);
});
test('idempotent existing matching classification performs no UPDATE', async () => {
  const { state, pool } = fixture({ existing:'CUT', conflicts:[{id:1,machine_name:'Máy cắt số 1',gc_work_type:'CUT'}] });
  assert.deepEqual(await prepareTestGcWorkType(pool,env), { status:'prepared',mapped:1 });
  assert.equal(state.updates,0); assert.equal(state.commits,1); assert.equal(state.releases,1);
});
test('missing column is created only after approval and verified again', async () => {
  const { state, pool } = fixture({ column:null });
  assert.deepEqual(await prepareTestGcWorkType(pool,env), { status:'prepared',mapped:1 });
  assert.equal(state.ddl,1); assert.equal(state.updates,1); assert.equal(state.commits,1);
  assert.equal(state.begins,1); assert.equal(state.rollbacks,0);
  assert.ok(state.queries.findIndex(q => q.sql.startsWith('ALTER TABLE')) < state.queries.findIndex(q => q.sql.startsWith('UPDATE machines')));
});
test('DDL error fails closed with no DML', async () => {
  const s = await rejected({ column:null, ddlError:new Error('DDL_FAILED') }, env, 'DDL_FAILED');
  assert.equal(s.updates,0); assert.equal(s.commits,0);
});
test('concurrent mapping change rolls back before DML', async () => {
  const s = await rejected({ locked:[{ id:1,machine_name:'Máy lồng số 1',gc_work_type:null,process_code:'GC' }] }, env, 'TEST_GC_MIGRATION_CONCURRENT_MAPPING_CHANGE');
  assert.equal(s.updates,0); assert.equal(s.rollbacks,1); assert.equal(s.commits,0);
});
test('concurrent write with zero affected rows rolls back', async () => {
  const s = await rejected({ affectedRows:0 }, env, 'TEST_GC_MIGRATION_CONCURRENT_WRITE');
  assert.equal(s.updates,1); assert.equal(s.rollbacks,1); assert.equal(s.commits,0);
});
test('DML failure rolls back the transaction', async () => {
  const s = await rejected({ updateError:new Error('WRITE_FAILED') }, env, 'WRITE_FAILED');
  assert.equal(s.begins,1); assert.equal(s.rollbacks,1); assert.equal(s.commits,0);
});
test('commit error is surfaced and never retried automatically', async () => {
  const s = await rejected({ commitError:new Error('COMMIT_UNKNOWN') }, env, 'COMMIT_UNKNOWN');
  assert.equal(s.commits,1); assert.equal(s.rollbacks,1); assert.equal(s.updates,1);
});

test('missing column with unapproved mapping never attempts DDL', async () => {
  const s = await rejected({ column:null }, { ...env, KTC_TEST_GC_MAPPING_APPROVED:'false' }, 'TEST_GC_MIGRATION_MAPPING_APPROVAL_REQUIRED');
  assert.equal(s.ddl,0); assert.equal(s.updates,0); assert.equal(s.begins,0);
});
test('invalid existing classification blocks DML and DDL', async () => {
  const s = await rejected({ invalidCount:1 }, env, 'TEST_GC_MIGRATION_INVALID_EXISTING_VALUE');
  assert.equal(s.ddl,0); assert.equal(s.updates,0);
});
test('no mutation SQL targets MAIN or unrelated tables', async () => {
  const { state, pool } = fixture();
  await prepareTestGcWorkType(pool, env);
  const mutations = state.queries.filter(q => /^(UPDATE|ALTER|INSERT|DELETE|DROP|CREATE)\b/i.test(q.sql));
  assert.equal(mutations.length, 1);
  assert.match(mutations[0].sql, /^UPDATE machines m JOIN processes p /);
  assert.doesNotMatch(mutations[0].sql, /worker_management\.|production_reports|users|notifications/i);
});

test('rejects missing column after DDL if resulting schema is incompatible', async () => {
  const s = await rejected({ column:null, columnAfterDdl:{ COLUMN_TYPE:'varchar(20)', IS_NULLABLE:'YES', COLUMN_DEFAULT:null } }, env, 'TEST_GC_MIGRATION_COLUMN_INCOMPATIBLE');
  assert.equal(s.ddl,1); assert.equal(s.updates,0); assert.equal(s.begins,0);
});
test('deadlock during UPDATE rolls back without automatic retry', async () => {
  const error = Object.assign(new Error('DEADLOCK'), { code:'ER_LOCK_DEADLOCK', errno:1213 });
  const s = await rejected({ updateError:error }, env, 'DEADLOCK');
  assert.equal(s.updates,1); assert.equal(s.begins,1); assert.equal(s.rollbacks,1); assert.equal(s.commits,0);
});
test('rollback failure surfaces aggregate error rather than hiding failure', async () => {
  const { state, pool } = fixture({ updateError:new Error('WRITE_FAILED'), rollbackError:new Error('ROLLBACK_FAILED') });
  await assert.rejects(prepareTestGcWorkType(pool,env), error =>
    error instanceof AggregateError && error.message === 'TEST_GC_MIGRATION_ROLLBACK_FAILED' &&
    error.errors.length === 2);
  assert.equal(state.rollbacks,1); assert.equal(state.releases,1);
});
test('rejects empty runtime database identity instead of silently defaulting', async () => {
  const s = await rejected({ database:'' }, env, 'TEST_SEED_DATABASE_MISMATCH');
  assert.equal(s.ddl,0); assert.equal(s.updates,0);
});
