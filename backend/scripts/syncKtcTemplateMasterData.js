#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');
const template = require('../config/ktcTemplateMasterData');

const cfg = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectTimeout: 10000,
};

const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const ordinalCode = (prefix, index) => `${prefix}_${String(index + 1).padStart(3, '0')}`;
function codeFor(prefix, index, name) {
  if (prefix === 'DEF_K2') return ordinalCode('K2_NG', index);
  if (prefix === 'DEF_MAI') return ordinalCode('MAI_NG', index);
  if (prefix === 'DEF_GC') {
    const match = String(name || '').match(/^((?:CAT|LONG)\d{2})\s*-/i);
    if (!match) throw new Error(`GC defect label must start with CATxx/LONGxx: ${name}`);
    return match[1].toUpperCase();
  }
  return ordinalCode(`KTC_${prefix}`, index);
}
const apply = process.argv.includes('--apply');

function validateArguments() {
  const supported = new Set(['--apply', '--dry-run']);
  for (const arg of process.argv.slice(2)) {
    if (!supported.has(arg)) throw new Error('Supported flags: --dry-run (default), --apply');
  }
  if (process.argv.includes('--apply') && process.argv.includes('--dry-run')) {
    throw new Error('Choose either --dry-run or --apply, not both.');
  }
  if (!cfg.user || !cfg.password || !cfg.database) {
    throw new Error('DB_USER, DB_PASSWORD, and DB_NAME must be provided via environment variables.');
  }
  if (apply && (process.env.KTC_DB_ENV !== 'TEST' || process.env.KTC_ALLOW_TEMPLATE_MASTER_SYNC !== '1')) {
    throw new Error('Apply is blocked. Set KTC_DB_ENV=TEST and KTC_ALLOW_TEMPLATE_MASTER_SYNC=1 explicitly.');
  }
  if (apply && !/(test|staging|stage|dev)/i.test(cfg.database)) {
    throw new Error('Apply is blocked because DB_NAME does not look like a test/staging/dev database.');
  }
}

async function resolveProcessIds(db) {
  // Resolve only processes managed by this template; SX3 has its own master-data flow.
  const codes = Object.keys(template);
  const placeholders = codes.map(() => '?').join(', ');
  const [rows] = await db.execute(
    `SELECT id, process_code, process_name, status
       FROM processes
      WHERE process_code IN (${placeholders})`,
    codes,
  );
  const byCode = new Map();
  for (const row of rows) {
    const code = String(row.process_code || '').trim().toUpperCase();
    if (byCode.has(code)) throw new Error(`Duplicate process_code in database: ${code}`);
    byCode.set(code, row);
  }
  for (const code of codes) {
    if (!byCode.has(code)) throw new Error(`Required process is missing from database: ${code}`);
  }
  return byCode;
}

function buildTypePlan(rows, names, table, processId, codePrefix) {
  const nameColumn = table === 'defect_types' ? 'defect_name' : 'deduction_name';
  const codeColumn = table === 'defect_types' ? 'defect_code' : 'deduction_code';
  const target = names.map((name, index) => ({
    name,
    normalized: normalize(name),
    sortOrder: index + 1,
    code: codeFor(codePrefix, index, name),
  }));
  const seen = new Set();
  for (const item of target) {
    if (!item.normalized || seen.has(item.normalized)) {
      throw new Error(`Duplicate/empty template label for ${table}, process_id=${processId}: ${item.name}`);
    }
    seen.add(item.normalized);
  }

  const byName = new Map();
  for (const row of rows) {
    const key = normalize(row.item_name);
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }

  const codeOwners = new Map(rows.map((row) => [String(row.item_code || '').trim().toUpperCase(), row]));
  const actions = [];
  for (const item of target) {
    const matches = byName.get(item.normalized) || [];
    const codeOwner = codeOwners.get(item.code.toUpperCase());
    if (codeOwner && normalize(codeOwner.item_name) !== item.normalized) {
      throw new Error(`Target code collision in ${table} for ${item.code}; existing row id=${codeOwner.id}, label=${codeOwner.item_name}`);
    }
    const keep = codeOwner || matches[0];
    if (keep) {
      if (String(keep.item_code || '').trim() !== item.code || keep.status !== 'active' || Number(keep.sort_order) !== item.sortOrder) {
        actions.push({ kind: 'activate', table, id: keep.id, codeColumn, code: item.code, sortOrder: item.sortOrder, label: keep.item_name });
      }
      for (const duplicate of matches.filter((row) => Number(row.id) !== Number(keep.id))) {
        if (duplicate.status !== 'inactive') {
          actions.push({ kind: 'deactivate', table, id: duplicate.id, label: duplicate.item_name });
        }
      }
    } else {
      actions.push({ kind: 'insert', table, processId, codeColumn, nameColumn, code: item.code, label: item.name, sortOrder: item.sortOrder });
    }
  }

  for (const row of rows) {
    if (!seen.has(normalize(row.item_name)) && row.status !== 'inactive') {
      actions.push({ kind: 'deactivate', table, id: row.id, label: row.item_name });
    }
  }
  return { actions, expectedActiveCount: target.length };
}

async function loadTypeRows(db, table, processId) {
  const codeColumn = table === 'defect_types' ? 'defect_code' : 'deduction_code';
  const nameColumn = table === 'defect_types' ? 'defect_name' : 'deduction_name';
  const [rows] = await db.execute(
    `SELECT id, ${codeColumn} AS item_code, ${nameColumn} AS item_name, sort_order, status
       FROM ${table}
      WHERE process_id = ?
      ORDER BY id`,
    [processId],
  );
  return rows;
}

async function applyTypeActions(db, actions) {
  for (const action of actions) {
    if (action.kind === 'activate') {
      await db.execute(
        `UPDATE ${action.table} SET ${action.codeColumn} = ?, sort_order = ?, status = 'active' WHERE id = ?`,
        [action.code, action.sortOrder, action.id],
      );
    } else if (action.kind === 'deactivate') {
      await db.execute(`UPDATE ${action.table} SET status = 'inactive' WHERE id = ?`, [action.id]);
    } else if (action.table === 'defect_types') {
      await db.execute(
        `INSERT INTO defect_types (process_id, defect_code, defect_name, sort_order, status)
         VALUES (?, ?, ?, ?, 'active')`,
        [action.processId, action.code, action.label, action.sortOrder],
      );
    } else {
      await db.execute(
        `INSERT INTO deduction_types (process_id, deduction_code, deduction_name, sort_order, status)
         VALUES (?, ?, ?, ?, 'active')`,
        [action.processId, action.code, action.label, action.sortOrder],
      );
    }
  }
}

async function main() {
  validateArguments();
  const db = await mysql.createConnection(cfg);
  try {
    const [identity] = await db.execute('SELECT DATABASE() AS database_name');
    if (String(identity[0]?.database_name || '') !== cfg.database) {
      throw new Error('Connected database does not match DB_NAME; refusing to continue.');
    }

    const processes = await resolveProcessIds(db);
    const plan = [];
    for (const [processCode, config] of Object.entries(template)) {
      const process = processes.get(processCode);
      plan.push({ kind: 'activate_process', processCode, processId: process.id });
      for (const [table, names, prefix] of [
        ['defect_types', config.defects || [], `DEF_${processCode}`],
        ['deduction_types', config.deductions || [], `DED_${processCode}`],
      ]) {
        const rows = await loadTypeRows(db, table, process.id);
        const result = buildTypePlan(rows, names, table, process.id, prefix);
        plan.push(...result.actions);
        plan.push({ kind: 'verify_count', table, processCode, processId: process.id, expected: result.expectedActiveCount });
      }
    }
    console.log(JSON.stringify({
      mode: apply ? 'APPLY' : 'DRY_RUN',
      dbHost: cfg.host,
      dbPort: cfg.port,
      dbName: cfg.database,
      processIdsResolvedBy: 'process_code',
      processes: [...processes.values()].map(({ id, process_code, process_name }) => ({ id, process_code, process_name })),
      plannedActions: plan,
    }, null, 2));

    if (!apply) {
      console.log('DRY_RUN_ONLY_NO_ROWS_CHANGED');
      return;
    }

    await db.beginTransaction();
    try {
      for (const item of plan) {
        if (item.kind === 'activate_process') {
          await db.execute("UPDATE processes SET status = 'active' WHERE id = ?", [item.processId]);
        } else if (item.kind === 'activate' || item.kind === 'deactivate' || item.kind === 'insert') {
          await applyTypeActions(db, [item]);
        }
      }

      for (const item of plan.filter((entry) => entry.kind === 'verify_count')) {
        const [rows] = await db.execute(
          `SELECT COUNT(*) AS total FROM ${item.table} WHERE process_id = ? AND status = 'active'`,
          [item.processId],
        );
        const actual = Number(rows[0]?.total || 0);
        if (actual !== item.expected) {
          throw new Error(`Post-sync verification failed: ${item.processCode}.${item.table}; expected ${item.expected}, got ${actual}`);
        }
      }
      for (const [processCode, table, column, prefix] of [
        ['MAI', 'defect_types', 'defect_code', 'MAI_NG_'],
        ['K2', 'defect_types', 'defect_code', 'K2_NG_'],
        ['K2', 'deduction_types', 'deduction_code', 'KTC_DED_K2_'],
      ]) {
        const processId = processes.get(processCode).id;
        const [rows] = await db.execute(
          `SELECT COUNT(*) AS total FROM ${table}
            WHERE process_id = ? AND status = 'active' AND ${column} NOT LIKE ?`,
          [processId, `${prefix}%`],
        );
        if (Number(rows[0]?.total || 0) !== 0) {
          throw new Error(`Post-sync code-prefix verification failed: ${processCode}.${table} requires ${prefix}`);
        }
      }
      // SX3 is intentionally outside this template sync and is left untouched.
      await db.commit();
      console.log('KTC_TEMPLATE_MASTER_SYNC_APPLIED_AND_VERIFIED');
    } catch (error) {
      await db.rollback();
      throw error;
    }
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error('KTC_TEMPLATE_MASTER_SYNC_FAIL:', error.message);
  process.exitCode = 1;
});
