const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('temp report lifecycle creates immutable versions at create/update/reject/approve', () => {
  // Create-time versioning moved from the create model into the submission service.
  const create = read('services/productionTempSubmissionService.js');
  const auditWriter = read('services/productionTempSubmissionAuditService.js');
  const update = read('models/productionTempUpdateModel.js');
  const approval = read('models/productionTempApprovalModel.js');

  // Creation snapshots are written in a single batched audit transaction.
  // The old per-report loadTempReportSnapshot/createReportVersion calls were removed.
  assert.match(auditWriter, /const createAuditAfterChildrenBatch = async/);
  assert.match(auditWriter, /SELECT t\.\*, \(SELECT COALESCE\(MAX\(v\.version_no\),0\) FROM report_versions v WHERE v\.report_type='temp' AND v\.report_id=t\.id\) AS _ktc_audit_max_version, EXISTS \\(SELECT 1 FROM production_temp_defects d WHERE d\\.temp_report_id=t\\.id\\) AS _ktc_has_defects, EXISTS \\(SELECT 1 FROM production_temp_deductions d WHERE d\\.temp_report_id=t\\.id\\) AS _ktc_has_deductions, EXISTS \\(SELECT 1 FROM production_temp_machine_lines l WHERE l\\.temp_report_id=t\\.id\\) AS _ktc_has_machine_lines FROM production_reports_temp t WHERE t\.id IN/);
  assert.match(auditWriter, /production_temp_machine_defects/);
  assert.match(auditWriter, /INSERT INTO report_versions \(report_type,report_id,version_no,snapshot_json,change_reason,created_by\)/);
  assert.match(auditWriter, /versionValues\.push\(\["temp", id,/);
  assert.match(create, /await profile\.measure\('audit',\s*\(\)\s*=>\s*createAuditAfterChildrenBatch\(/);
  assert.match(auditWriter, /Tạo báo cáo chờ duyệt/);

  assert.match(update, /oldSnapshot\s*=\s*await AuditService\.loadTempReportSnapshot/);
  assert.match(update, /newSnapshot\s*=\s*await AuditService\.loadTempReportSnapshot/);
  assert.match(update, /createReportVersion\(\{/);
  assert.match(update, /RESUBMIT/);
  assert.match(update, /TEMP_REPORT_RESUBMITTED/);

  assert.match(approval, /rejectedSnapshot\s*=\s*await AuditService\.loadTempReportSnapshot/);
  assert.match(approval, /Bị từ chối:/);
  assert.match(approval, /approvedTempSnapshot\s*=\s*await AuditService\.loadTempReportSnapshot/);
  assert.match(approval, /Được duyệt thành báo cáo chính thức/);
});

test('temp edit audit uses current report_edit_logs JSON schema, not removed legacy columns', () => {
  const update = read('models/productionTempUpdateModel.js');
  const schema = read('database/KTC_FULL_DATABASE_CANONICAL_20260817.sql');

  assert.match(schema, /report_edit_logs[\s\S]*user_id[\s\S]*old_data[\s\S]*new_data[\s\S]*changed_fields[\s\S]*note/);
  assert.match(update, /INSERT INTO report_edit_logs \(report_type,report_id,user_id,old_data,new_data,changed_fields,note\)/);
  assert.doesNotMatch(update, /changed_by/);
  assert.doesNotMatch(update, /field_name/);
  assert.doesNotMatch(update, /old_value/);
  assert.doesNotMatch(update, /new_value/);
});

test('temp snapshot includes child detail and machine detail for forensic comparison', () => {
  const audit = read('services/auditService.js');
  assert.match(audit, /async function loadTempReportSnapshot/);
  assert.match(audit, /production_temp_defects/);
  assert.match(audit, /production_temp_deductions/);
  assert.match(audit, /production_temp_machine_lines/);
  assert.match(audit, /production_temp_machine_defects/);
  assert.match(audit, /machine_lines:/);
  assert.match(audit, /loadTempReportSnapshot,/);
});

test('batched creation audit preserves versions, decimal children and transaction lifecycle', async () => {
  const vm = require('node:vm');
  const source = read('services/productionTempSubmissionAuditService.js');
  const connection = { release() { events.push('release'); } };
  const events = [];
  const writes = [];
  let failAt = '';
  const parent = { id: 7, tt_ok: '12.35', _ktc_audit_max_version: 4 };
  const child = { id: 19, temp_report_id: 7, ok_quantity: '12.35' };
  const defect = { id: 20, machine_line_id: 19, quantity: '0.15' };
  const parentDefect = { id: 21, temp_report_id: 7, quantity: '0.15' };
  const deduction = { id: 22, temp_report_id: 7, hours: '0.25' };
  const moduleObject = { exports: {} };
  const adapter = {
    getConnection: async () => connection,
    beginTransaction: async (c) => { assert.equal(c, connection); events.push('begin'); },
    commit: async (c) => { assert.equal(c, connection); events.push('commit'); },
    query: async (c, sql, params) => {
      assert.equal(c, connection);
      if (sql.startsWith('SELECT t.*')) { assert.deepEqual(Array.from(params), [7, 8]); return [parent, { id: 8, _ktc_audit_max_version: 0 }]; }
      if (sql.includes('FROM production_temp_defects')) return [parentDefect];
      if (sql.includes('FROM production_temp_deductions')) return [deduction];
      if (sql.includes('FROM production_temp_machine_lines')) return [child];
      if (sql.includes('FROM production_temp_machine_defects')) { assert.deepEqual(Array.from(params), [19]); return [defect]; }
      const table = sql.match(/^INSERT INTO (\w+)/)?.[1];
      assert.ok(table, sql);
      if (table === failAt) throw new Error('synthetic audit failure');
      writes.push([table, Array.from(params)]);
      events.push(table);
      return {};
    }
  };
  vm.runInNewContext(source, { module: moduleObject, require: (name) => {
    assert.equal(name, '../models/productionTempModelShared');
    return adapter;
  } });
  const writer = moduleObject.exports.createSubmissionAuditWriter(async (c) => {
    assert.equal(c, connection); events.push('rollback');
  });
  const input = { tempIds: [7, 8, 7], audit: { userId: 3 }, data: { process_id: 6, work_date: '2026-12-09', shift: 'A' }, requestIds: ['a', 'b'], logicalDuplicateKey: 'synthetic' };
  await writer(input);
  assert.deepEqual(events, ['begin', 'report_versions', 'report_action_logs', 'activity_logs', 'commit', 'release']);
  const versions = writes[0][1];
  assert.deepEqual(versions.slice(0, 3), ['temp', 7, 5]);
  assert.deepEqual(versions.slice(6, 9), ['temp', 8, 1]);
  assert.deepEqual(JSON.parse(versions[3]), { id: 7, tt_ok: '12.35', defects: [parentDefect], deductions: [deduction], machine_lines: [{ ...child, defects: [defect] }] });
  assert.deepEqual(JSON.parse(versions[9]), { id: 8, defects: [], deductions: [], machine_lines: [] });
  assert.equal(parent._ktc_audit_max_version, 4);
  assert.equal(writes[1][1].length, 14);
  assert.equal(writes[2][1].length, 16);
  assert.deepEqual(writes[1][1].slice(0, 4), ['temp', 7, 3, 'CREATE']);
  assert.deepEqual(writes[2][1].slice(0, 4), [3, 'CREATE_REPORT', 'temp_report', '7']);
  assert.equal(JSON.parse(writes[2][1][5]).clientRequestId, 'a');
  for (const table of ['report_versions', 'report_action_logs', 'activity_logs']) {
    events.length = 0; writes.length = 0; failAt = table;
    await assert.rejects(writer(input), /synthetic audit failure/);
    assert.equal(events.includes('commit'), false);
    assert.deepEqual(events.slice(-2), ['rollback', 'release']);
    assert.equal(events.filter(e => e === 'release').length, 1);
  }
});
