'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeCloudflareResult,
  normalizeNotificationBackfillQuery,
  normalizeApprovedMachineEventQuery,
} = require('../config/cloudflareTidbCompatibility.cjs');

test('compatibility module imports without DB driver, environment, or network', () => {
  assert.equal(typeof normalizeCloudflareResult, 'function');
  assert.equal(typeof normalizeNotificationBackfillQuery, 'function');
  assert.equal(typeof normalizeApprovedMachineEventQuery, 'function');
});

test('TiDB SELECT preserves row arrays; UPDATE with empty rows preserves write metadata', () => {
  const selected = normalizeCloudflareResult({ rows: [{ id: 1740001 }], rowsAffected: 1 }, 'SELECT id FROM production_reports_temp');
  assert.deepEqual(selected[0], [{ id: 1740001 }]);

  const updated = normalizeCloudflareResult({ rows: [], rowsAffected: 1 }, 'UPDATE production_reports_temp SET status=? WHERE id=?');
  assert.equal(updated[0].affectedRows, 1);
  assert.equal(updated[0].changedRows, 1);
  const noMatch = normalizeCloudflareResult({ rows: [], rowsAffected: 0 }, 'UPDATE production_reports_temp SET status=? WHERE id=?');
  assert.equal(noMatch[0].affectedRows, 0);
  const inserted = normalizeCloudflareResult({ rows: [], rowsAffected: 1, lastInsertId: 77 }, 'INSERT INTO production_reports VALUES (?)');
  assert.equal(inserted[0].insertId, 77);
});

test('notification SQL rewrite preserves quoted question marks and substitutes only safe IDs', () => {
  const sql = "INSERT INTO notifications (user_id, link, note) SELECT ?, '?source=approved', 'literal ?'";
  const { sql: normalized, params } = normalizeNotificationBackfillQuery(sql, [15]);
  assert.match(normalized, /SELECT 15, CONCAT\(CHAR\(63\), 'source=approved'\), 'literal \?'/);
  assert.deepEqual(params, []);
  assert.deepEqual(normalizeNotificationBackfillQuery(sql, [0]), { sql, params: [0] });
  assert.deepEqual(normalizeNotificationBackfillQuery('SELECT ?', [15]), { sql: 'SELECT ?', params: [15] });
});

test('approved machine-event rewrite does not mutate unrelated SQL or parameters', () => {
  const sql = "SELECT * FROM machine_production_events WHERE status='pending' AND machine_code=?";
  const params = ['M-1'];
  assert.deepEqual(normalizeApprovedMachineEventQuery(sql, params), { sql, params });
  assert.deepEqual(params, ['M-1']);
});

test('Cloudflare split TiDB credentials are percent-encoded before driver connection', async () => {
  const previousEnv = {
    KTC_CLOUDFLARE_WORKER: process.env.KTC_CLOUDFLARE_WORKER,
    DB_HOST: process.env.DB_HOST,
    DB_PORT: process.env.DB_PORT,
    DB_USER: process.env.DB_USER,
    DB_PASSWORD: process.env.DB_PASSWORD,
    DB_NAME: process.env.DB_NAME,
  };
  const previousGlobals = {
    worker: globalThis.__KTC_CLOUDFLARE_WORKER,
    connect: globalThis.__KTC_TIDB_CONNECT,
    env: globalThis.__KTC_CLOUDFLARE_ENV,
  };
  let capturedUrl = '';
  try {
    process.env.KTC_CLOUDFLARE_WORKER = 'true';
    process.env.DB_HOST = 'tidb.example';
    process.env.DB_PORT = '4000';
    process.env.DB_USER = 'worker@branch';
    process.env.DB_PASSWORD = 'p@ss%word';
    process.env.DB_NAME = 'worker_management_test';
    globalThis.__KTC_CLOUDFLARE_WORKER = true;
    globalThis.__KTC_CLOUDFLARE_ENV = {};
    globalThis.__KTC_TIDB_CONNECT = ({ url }) => {
      capturedUrl = url;
      return { execute: async () => ({ rows: [{ ok: 1 }] }) };
    };
    delete require.cache[require.resolve('../config/db')];
    const db = require('../config/db');
    await db.promise().query('SELECT 1 AS ok');
    const parsed = new URL(capturedUrl);
    assert.equal(decodeURIComponent(parsed.username), process.env.DB_USER);
    assert.equal(decodeURIComponent(parsed.password), process.env.DB_PASSWORD);
    assert.equal(/%(?![0-9A-Fa-f]{2})/.test(parsed.username), false);
    assert.equal(/%(?![0-9A-Fa-f]{2})/.test(parsed.password), false);
    assert.equal(decodeURIComponent(parsed.pathname.slice(1)), process.env.DB_NAME);
    await db.closePool();
  } finally {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (previousGlobals.worker === undefined) delete globalThis.__KTC_CLOUDFLARE_WORKER;
    else globalThis.__KTC_CLOUDFLARE_WORKER = previousGlobals.worker;
    if (previousGlobals.connect === undefined) delete globalThis.__KTC_TIDB_CONNECT;
    else globalThis.__KTC_TIDB_CONNECT = previousGlobals.connect;
    if (previousGlobals.env === undefined) delete globalThis.__KTC_CLOUDFLARE_ENV;
    else globalThis.__KTC_CLOUDFLARE_ENV = previousGlobals.env;
    delete require.cache[require.resolve('../config/db')];
  }
});

test('Task19 effective identity rejects both directions before business SQL or transaction; successful connection checks once', async()=>{
 const keys=['KTC_CLOUDFLARE_WORKER','KTC_ENVIRONMENT','TIDB_DATABASE_URL'];
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const globals=['__KTC_CLOUDFLARE_WORKER','__KTC_TIDB_CONNECT','__KTC_CLOUDFLARE_ENV'];
 const previous=Object.fromEntries(globals.map(k=>[k,globalThis[k]]));
 try{
  for(const [environment,expected,wrong] of [['test','worker_management_test','worker_management'],['production','worker_management','worker_management_test']]){
   for(const actual of [wrong,null,expected]){
    process.env.KTC_CLOUDFLARE_WORKER='true';
    process.env.KTC_ENVIRONMENT=environment;
    process.env.TIDB_DATABASE_URL='mysql://fixture:fixture@invalid.example:4000/'+expected;
    globalThis.__KTC_CLOUDFLARE_WORKER=true;
    globalThis.__KTC_CLOUDFLARE_ENV={};
    const calls=[];
    globalThis.__KTC_TIDB_CONNECT=()=>({
      async execute(sql){calls.push(sql);return {rows:[sql==='SELECT DATABASE() AS database_name'?{database_name:actual}:{ok:1}]};},
      async begin(){calls.push('BEGIN');throw new Error('unexpected begin');}
    });
    delete require.cache[require.resolve('../config/db')];
    const db=require('../config/db');
    const conn=await db.promise().getConnection();
    try{
      if(actual!==expected){
       await assert.rejects(conn.query('SELECT * FROM production_reports'),{code:'KTC_DB_IDENTITY_MISMATCH'});
       await assert.rejects(conn.execute('UPDATE production_reports SET status=?',['approved']),{code:'KTC_DB_IDENTITY_MISMATCH'});
       await assert.rejects(conn.beginTransaction(),{code:'KTC_DB_IDENTITY_MISMATCH'});
       assert.deepEqual(calls,['SELECT DATABASE() AS database_name']);
      }else{
       await conn.query('SELECT 1');await conn.query('SELECT 2');
       assert.deepEqual(calls,['SELECT DATABASE() AS database_name','SELECT 1','SELECT 2']);
      }
    }finally{await conn.release();await db.closePool();}
   }
  }
 }finally{
  for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  for(const [k,v] of Object.entries(previous)){if(v===undefined)delete globalThis[k];else globalThis[k]=v;}
  delete require.cache[require.resolve('../config/db')];
 }
});
