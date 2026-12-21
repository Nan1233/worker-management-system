'use strict';

const { runTestSeedTransaction } = require('./testSeedTransaction');
const { PROCESS_CODES } = require('./testSeedManagementFixture');
const { createStandardResolver } = require('./standardResolutionService');
const { normalizeMachineGcWorkType } = require('../utils/gcMachineWorkType');

// Minimal canonical fallback rows from KTC_FULL_DATABASE_CANONICAL_20260817.sql.
// GC machines cannot be provisioned from that SQL: it lacks gc_work_type.
// CAN/EP remain excluded from scored report generation; no feature flags changed.
const PRODUCTS = Object.freeze({
  GC: ['Cắt', 'c0575', 1460],
  MAI: ['MÀI', '9149-2', 200],
  DO: ['ĐO', '6270', 380],
  K1: ['NGƯỜI MỚI NQ', 'hk 247', 175],
  K2: ['ĐÓNG GÓI CHT', 'đg6491', 64800],
  XLBV: ['XLBV', '3901', 80],
  EP: ['ÉP', 'D006P-2', 617.1]
});
const SEED_KEY = 'ktc-test-production-masters-v1';
function fail(code, detail) { throw new Error(code + ':' + detail); }
function safeId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) fail('TEST_SEED_INVALID_ID', value);
  return id;
}
async function seedTestProductionMasters(pool, env = process.env, lease = null, firstDate = null) {
  return runTestSeedTransaction(pool, SEED_KEY, async connection => {
    const query = async (sql, params = []) => (await connection.query(sql, params))[0];
    const resolver = createStandardResolver({ query, cacheResults: false });
    const processes = await query('SELECT id, process_code FROM processes WHERE status=? AND process_code IN (' + PROCESS_CODES.map(() => '?').join(',') + ')', ['active', ...PROCESS_CODES]);
    if (processes.length !== PROCESS_CODES.length || new Set(processes.map(p => p.process_code)).size !== PROCESS_CODES.length || new Set(processes.map(p => safeId(p.id))).size !== PROCESS_CODES.length) fail('TEST_SEED_PROCESS_MISSING', 'masters');
    const dates = await query("SELECT DATE_FORMAT(DATE_SUB(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR), INTERVAL 6 DAY), '%Y-%m-%d') AS first_date");
    const first = firstDate ?? dates[0]?.first_date;
    if (typeof first !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(first)) fail('TEST_SEED_DATE_INVALID', 'masters');
    for (const code of PROCESS_CODES) {
      const pid = safeId(processes.find(p => p.process_code === code)?.id);
      if (code !== 'CVK') {
        for (const [table, key, name, value, label] of [
          ['defect_types', 'defect_code', 'defect_name', 'KQD', 'KQD'],
          ['deduction_types', 'deduction_code', 'deduction_name', 'THIEU_SAN_LUONG', 'Thiếu sản lượng']
        ]) {
          const rows = await query('SELECT id FROM ' + table + ' WHERE process_id=? AND status=? LIMIT 1', [pid, 'active']);
          if (!rows.length) {
            const result = await query('INSERT INTO ' + table + ' (process_id,' + key + ',' + name + ',sort_order,status) VALUES (?,?,?,?,?)', [pid,value,label,1,'active']);
            if (result.affectedRows !== 1) fail('TEST_SEED_MASTER_INSERT_FAILED', code);
          }
        }
      }
      if (['CVK','CAN','EP'].includes(code)) continue;
      let machines = [];
      if (['GC','MAI','DO','K1','K2'].includes(code)) {
        machines = await query('SELECT id,machine_code,is_automatic' + (code === 'GC' ? ',gc_work_type' : '') + ' FROM machines WHERE process_id=? AND status=? ORDER BY id', [pid,'active']);
        if (!machines.length && ['MAI','DO'].includes(code)) {
          const result = await query('INSERT INTO machines (process_id,machine_code,machine_name,status) VALUES (?,?,?,?)', [pid,'1','1','active']);
          if (result.affectedRows !== 1) fail('TEST_SEED_MACHINE_INSERT_FAILED', code);
          machines = await query('SELECT id,machine_code,is_automatic FROM machines WHERE process_id=? AND status=? ORDER BY id', [pid,'active']);
        }
        if (code === 'GC') machines = machines.filter(m => normalizeMachineGcWorkType(m.gc_work_type) && Number(m.is_automatic) === 0);
        if (!machines.length) fail('TEST_SEED_MACHINE_MISSING', code);
      }
      const fallback = PRODUCTS[code];
      if (!fallback && code !== 'SX3') fail('TEST_SEED_PRODUCT_MISSING', code);
      let products = await query('SELECT id,product_code,work_type FROM product_standards WHERE process_id=? AND status=? ORDER BY id', [pid,'active']);
      if (!products.length) {
        if (!fallback) fail('TEST_SEED_PRODUCT_MISSING', code);
        const result = await query('INSERT INTO product_standards (process_id,work_type,product_code,standard_output,exclude_kqd_from_tt,status) VALUES (?,?,?,?,?,?)', [pid,...fallback,0,'active']);
        if (result.affectedRows !== 1) fail('TEST_SEED_PRODUCT_INSERT_FAILED', code);
        products = await query('SELECT id,product_code,work_type FROM product_standards WHERE process_id=? AND status=? ORDER BY id', [pid,'active']);
      }
      // Try compatible pairs in stable order; only expected business rejections
      // may skip a candidate. Infrastructure errors abort the transaction.
      let selected = false;
      const rejected = new Set();
      candidate: for (const machine of (machines.length ? machines : [null])) {
        for (const product of products) {
          if (code === 'GC' && normalizeMachineGcWorkType(product.work_type) !== normalizeMachineGcWorkType(machine.gc_work_type)) continue;
          if (!String(product.product_code || '').trim()) continue;
          if (/-AUTO$/i.test(product.product_code) && (!machine || Number(machine.is_automatic) !== 1)) continue;
          const productId = safeId(product.id);
          const machineId = machine ? safeId(machine.id) : null;
          let valid = true;
          for (let offset = 0; offset < 7; offset++) {
            const date = new Date(first + 'T00:00:00Z');
            date.setUTCDate(date.getUTCDate() + offset);
            const workDate = date.toISOString().slice(0,10);
            let snapshot;
            try {
              snapshot = await resolver.resolveStandard({
                processId: pid, productCode: product.product_code,
                machineId, workDate,
                workType: code === 'GC' ? product.work_type : null,
                operationMode: machine ? 'MACHINE' : 'MANUAL'
              });
            } catch (error) {
              if (error.status !== 422 || !['HISTORICAL_STANDARD_NOT_FOUND','STANDARD_EFFECTIVE_RANGE_CONFLICT','STANDARD_WORK_TYPE_MISMATCH','GC_WORK_TYPE_MISMATCH','INVALID_STANDARD_VALUE'].includes(error.code)) throw error;
              rejected.add(error.code);
              valid = false;
              break;
            }
            if (snapshot.processId !== pid || snapshot.workDate !== workDate ||
                (snapshot.machineId ?? null) !== machineId ||
                snapshot.productCode !== String(product.product_code).trim() ||
                (snapshot.productStandardId != null && snapshot.productStandardId !== productId) ||
                !Number.isFinite(snapshot.standardOutput) || snapshot.standardOutput <= 0) {
              rejected.add('TEST_SEED_STANDARD_IDENTITY_MISMATCH');
              valid = false;
              break;
            }
          }
          if (valid) { selected = true; break candidate; }
        }
      }
      if (!selected) fail('TEST_SEED_COMPATIBLE_STANDARD_MISSING', code + ':' + [...rejected].join(','));
    }
  }, env, lease);
}
module.exports = { seedTestProductionMasters, SEED_KEY };
