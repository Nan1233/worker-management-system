'use strict';
// Guard for the Cloudflare Workers subrequest budget of POST /api/production-temp/approve.
// On the Free plan a single invocation may issue at most 50 subrequests and the TiDB HTTP driver
// turns every SQL statement (and BEGIN/COMMIT/ROLLBACK) into one subrequest. A 4-machine GC report
// used to need ~70 of them, so COMMIT/ROLLBACK failed and the transaction was left open.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const BACKEND = path.join(__dirname, '..');
const MACHINE_CODES = ['M05', 'M06', 'M07', 'M11'];
const PRODUCTS = ['CGYX-AUTO', 'C5770-AUTO'];

function build({ lines = 4, withEvents = true, failOn = null, existingApproved = false, noEventRows = false, lineStandardOutput = 500, defectsByLine = {}, tamperApproved = false, reportRows = null, staleFinalTransition = false, sharedApprovalState = null, commitError = null, rollbackError = null, editBeforeFinal = false } = {}) {
  const log = [];
  const calls = [];
  let nextId = 5000;
  let ownsApprovalClaim = false;
  const machineCodes = Array.from({ length: lines }, (_, i) => MACHINE_CODES[i] || `M${20 + i}`);
  const productOf = (i) => PRODUCTS[i % PRODUCTS.length];
  const report = {
    id: 900001, worker_id: 7, worker_user_id: 70, process_id: 1, process_code: 'GC', work_date: '2026-10-19', shift: 'DAY',
    operation_mode: 'MACHINE', operation_type: null, machine_no: machineCodes.join(', '), product_name: PRODUCTS.join(', '),
    total_time: 8, actual_time: 8, deduction_time: 0, standard_output: 0, standard_version_id: null, machine_standard_id: null,
    training_percent_snapshot: 100, exclude_kqd_from_tt_snapshot: 0, actual_output: 1000, tt_ok: 990, tt_ng: 10,
    extra_data: '{}', status: 'pending', updated_at: new Date('2026-10-19T10:00:00Z'),
  };
  const tempLines = machineCodes.map((code, i) => ({
    id: 100 + i, temp_report_id: 900001, machine_event_id: withEvents ? 300 + i : null, machine_id: 10 + i, machine_code: code,
    participation_start_at: '2026-10-19 08:00:00', participation_end_at: '2026-10-19 10:00:00',
    product_code: productOf(i), standard_version_id: 9, machine_standard_id: null, product_standard_id: 1, standard_output: lineStandardOutput,
    standard_source: 'PRODUCT_VERSION_MACHINE_FALLBACK', exclude_kqd_from_tt: 0, machine_time_hours: 2, ok_quantity: 10, ng_quantity: 1,
    maximum_output: 1000, deduction_time_hours: 0, deductions_json: '[]', counted_output: 10, earned_standard_hours: 0.02, defects_json: '[]', sort_order: i + 1,
  }));
  const events = noEventRows ? [] : machineCodes.map((code, i) => ({
    id: 300 + i, process_id: 1, machine_id: 10 + i, machine_code: code, product_code: productOf(i),
    work_date: '2026-10-19', shift: 'DAY', status: 'approved',
  }));
  const machineRows = machineCodes.map((code, i) => ({ id: 10 + i, machine_code: code, gc_work_type: 'CUT', max_workers_per_machine: 2, process_code: 'GC' }));

  const answer = (rawSql, params = []) => {
    const sql = String(rawSql).replace(/\s+/g, ' ');
    if (failOn && failOn.test(sql)) throw Object.assign(new Error('boom'), { code: 'ER_FAKE' });
    if (/FROM production_reports WHERE source_temp_id IN/.test(sql) || /SELECT id,source_temp_id,work_date FROM production_reports/.test(sql)) return existingApproved ? [{ id: 1, source_temp_id: 900001 }] : [];
    if (/FROM production_reports_temp t WHERE t.id IN/.test(sql)) return [];
    if (/SELECT DISTINCT temp\.\*/.test(sql)) return sharedApprovalState?.approved ? [] : (reportRows || [report]);
    if (/SELECT \* FROM production_reports_temp WHERE id=\? LIMIT 1 FOR UPDATE/.test(sql)) return [report];
    if (/FROM production_temp_machine_lines ml JOIN production_reports_temp r/.test(sql)) return tempLines.map((l) => ({ ...l, process_id: 1, work_date: report.work_date, shift: 'DAY', machine_no: report.machine_no, product_name: report.product_name, process_code: 'GC' }));
    if (/FROM production_temp_machine_lines ml LEFT JOIN machines m/.test(sql)) return tempLines.map((l) => ({ ...l, max_workers_per_machine: 2 }));
    if (/FROM production_temp_machine_lines WHERE temp_report_id=\?/.test(sql)) return tempLines.map((l) => ({ ...l }));
    if (/FROM production_temp_machine_defects/.test(sql)) return tempLines.flatMap((l) => (defectsByLine[l.id] || []).map((d, k) => ({ id: l.id * 10 + k, machine_line_id: l.id, ...d })));
    if (/SELECT process_code FROM processes/.test(sql)) return [{ process_code: 'GC' }];
    if (/FROM machine_production_events WHERE id=\?/.test(sql)) return events.filter((e) => e.id === Number(params[0]));
    if (/FROM machine_production_events/.test(sql)) return events;
    if (/FROM machines m JOIN processes p/.test(sql)) {
      const wantedCodes = params.filter((p) => typeof p === 'string').map((p) => String(p).toUpperCase());
      const wantedIds = params.filter((p) => typeof p === 'number');
      return machineRows.filter((m) => wantedCodes.includes(m.machine_code.toUpperCase()) || wantedIds.includes(m.id));
    }
    if (/FROM product_aliases/.test(sql)) return [];
    if (/FROM product_machine_standards/.test(sql)) return [];
    if (/FROM product_standards ps WHERE/.test(sql)) {
      const code = String(params[1] || '');
      return PRODUCTS.includes(code) ? [{ product_standard_id: 1, product_code: code, encoding_code: null, work_type: 'Cắt', standard_output: 500, exclude_kqd_from_tt: 0 }] : [];
    }
    if (/FROM product_standard_versions/.test(sql)) return [{ id: 9, process_id: 1, product_code: params[1] || 'X', standard_output: 500, exclude_kqd_from_tt: 0, version_no: 1, effective_from: '2026-01-01', effective_to: null, status: 'active' }];
    if (/SELECT \* FROM production_reports WHERE id=\?/.test(sql)) return [{ id: 5001, source_temp_id: 900001, worker_id: 7, process_id: 1, work_date: '2026-10-19', shift: 'DAY', status: 'approved', operation_mode: 'MACHINE', total_time: 8, actual_time: 8, standard_output: 0, actual_output: 1000, tt_ok: 990, tt_ng: 10, extra_data: '{}' }];
    if (/production_report_machine_lines/.test(sql) && /^SELECT/i.test(sql) && !/production_report_machine_defects/.test(sql)) return tempLines.map((l, i) => ({ ...l, id: l.id + 1000, report_id: 5001, machine_event_id: l.machine_event_id || (noEventRows ? null : 300 + i), machine_code: tamperApproved ? 'ZZ' : l.machine_code, standard_source: 'PROD_VERSION_MACH_FB' }));
    if (/^UPDATE production_reports_temp SET status='approved'/.test(sql)) {
      if (staleFinalTransition || editBeforeFinal || sharedApprovalState?.approved || sharedApprovalState?.claimed) return { affectedRows: 0 };
      if (sharedApprovalState) { sharedApprovalState.claimed = true; ownsApprovalClaim = true; }
      return { affectedRows: 1 };
    }
    if (/^INSERT/i.test(sql)) { nextId += 1; return { insertId: nextId, affectedRows: 1 }; }
    return [];
  };
  const record = (s, p) => { log.push(String(s).replace(/\s+/g, ' ').trim().slice(0, 140)); calls.push({ sql: String(s).replace(/\s+/g, ' ').trim(), params: p }); };
  const conn = {
    supportsBeginIsolation: true,
    query(sql, p, cb) {
      if (typeof p === 'function') { cb = p; p = []; }
      record(sql, p);
      let r; let err = null;
      try { r = answer(sql, p || []); } catch (e) { err = e; }
      if (!cb) return err ? Promise.reject(err) : Promise.resolve([r, []]);
      setImmediate(() => cb(err, r, []));
    },
    beginTransaction(a, b) { const cb = typeof a === 'function' ? a : b; record('BEGIN'); setImmediate(() => cb(null)); },
    commit(cb) { record('COMMIT'); if (commitError) return setImmediate(() => cb(commitError)); if (sharedApprovalState && ownsApprovalClaim) { sharedApprovalState.approved = true; sharedApprovalState.claimed = false; ownsApprovalClaim = false; } setImmediate(() => cb(null)); },
    rollback(cb) { record('ROLLBACK'); if (rollbackError) return setImmediate(() => cb(rollbackError)); if (sharedApprovalState && ownsApprovalClaim) { sharedApprovalState.claimed = false; ownsApprovalClaim = false; } setImmediate(() => cb(null)); },
    release() {},
  };
  const fakeDb = {
    getConnection(cb) { setImmediate(() => cb(null, conn)); },
    query(sql, p, cb) { if (typeof p === 'function') { cb = p; p = []; } record(sql); let r; let err = null; try { r = answer(sql, p || []); } catch (e) { err = e; } setImmediate(() => cb && cb(err, r, [])); },
    promise() { return { query: async (sql, p) => { record(sql, p); return [answer(sql, p || []), []]; } }; },
  };
  const names = ['services/productionTempReviewService', 'models/productionTempReviewModel', 'models/productionTempApprovalModel', 'models/productionTempModelShared', 'services/auditService',
    'services/standardResolutionService', 'services/machineProductionEventService', 'services/approvedVersionSnapshotService', 'services/factoryMachineRuleService'];
  for (const name of names) { try { delete require.cache[require.resolve(path.join(BACKEND, name))]; } catch { /* optional */ } }
  const original = Module._load;
  Module._load = function (request, parent, ...rest) { if (/config\/db$/.test(request)) return fakeDb; return original.call(this, request, parent, ...rest); };
  let Review;
  try { Review = require(path.join(BACKEND, 'services/productionTempReviewService.js')); } finally { Module._load = original; }
  return { Review, log, calls };
}

async function approve(opts, prebuiltContext = null) {
  const ctx = prebuiltContext || build(opts);
  const logOrig = console.log; const warnOrig = console.warn; const errOrig = console.error;
  console.log = () => {}; console.warn = () => {}; console.error = () => {};
  try {
    const result = await ctx.Review.approveSelected(opts?.targets || [{ id: 900001 }], 9, false);
    return { ...ctx, result };
  } catch (error) {
    return { ...ctx, error };
  } finally { console.log = logOrig; console.warn = warnOrig; console.error = errOrig; }
}

// Statements issued by the controller before the model (permission lookup, scope lookup, process scope)
// are not part of this harness; keep a fixed allowance for them.
const CONTROLLER_ALLOWANCE = 8;
const WORKER_FREE_LIMIT = 50;

test('approve 1 machine report succeeds', async () => {
  const { result, error, log } = await approve({ lines: 1 });
  assert.ifError(error);
  assert.equal(result.count, 1);
  assert.ok(log.some((s) => /^INSERT INTO production_reports /.test(s)));
  assert.equal(log.at(-1) === 'COMMIT' || log.includes('COMMIT'), true);
});

test('approve 4 machine report succeeds with every machine line copied', async () => {
  const { result, error, log } = await approve({ lines: 4 });
  assert.ifError(error);
  assert.equal(result.approved_ids.length, 1);
  assert.equal(log.filter((s) => /^INSERT INTO production_report_machine_lines/.test(s)).length >= 1, true);
  assert.equal(log.filter((s) => s === 'COMMIT').length, 1);
});

test('4-machine approval stays inside the Free-plan subrequest limit with headroom', async () => {
  const { error, log } = await approve({ lines: 4 });
  assert.ifError(error);
  assert.ok(log.length + CONTROLLER_ALLOWANCE <= WORKER_FREE_LIMIT - 6, `model statements=${log.length}`);
});

test('subrequests grow by at most 2 per extra machine line', async () => {
  const one = await approve({ lines: 1 });
  const four = await approve({ lines: 4 });
  const eight = await approve({ lines: 8 });
  assert.ifError(one.error); assert.ifError(four.error); assert.ifError(eight.error);
  assert.ok((eight.log.length - four.log.length) / 4 <= 2, `per-line growth ${(eight.log.length - four.log.length) / 4}`);
  assert.ok((four.log.length - one.log.length) / 3 <= 2, `per-line growth ${(four.log.length - one.log.length) / 3}`);
  assert.ok(eight.log.length + CONTROLLER_ALLOWANCE <= WORKER_FREE_LIMIT, `8 lines used ${eight.log.length}`);
});

test('shared GC machine without an approved production event is rejected and nothing is committed', async () => {
  const { error, log } = await approve({ lines: 4, withEvents: false, noEventRows: true });
  assert.ok(error, 'must be rejected');
  assert.equal(error.code, 'MACHINE_EVENT_REQUIRED');
  assert.equal(log.filter((s) => s === 'COMMIT').length, 0);
  assert.equal(log.filter((s) => /^INSERT INTO production_reports /.test(s)).length, 0);
  assert.equal(log.filter((s) => s === 'ROLLBACK').length, 1);
});

test('a saved standard that differs from the resolved standard is still rejected', async () => {
  const { error, log } = await approve({ lines: 4, lineStandardOutput: 123 });
  assert.ok(error, 'must be rejected');
  assert.equal(error.code, 'STANDARD_SNAPSHOT_MISMATCH');
  assert.equal(log.filter((s) => s === 'COMMIT').length, 0);
  assert.equal(log.filter((s) => /^INSERT INTO production_reports /.test(s)).length, 0);
});

test('a report that is no longer pending is rejected as stale (no duplicate approval on resubmit)', async () => {
  const { error, log } = await approve({ lines: 4, reportRows: [] });
  assert.ok(error);
  assert.equal(error.code, 'APPROVAL_SELECTION_STALE');
  assert.equal(log.filter((s) => /^INSERT INTO production_reports /.test(s)).length, 0);
  assert.equal(log.filter((s) => s === 'COMMIT').length, 0);
});

test('a failure inside the transaction rolls back and nothing is committed', async () => {
  const { error, log } = await approve({ lines: 4, failOn: /^INSERT INTO production_report_snapshots/ });
  assert.ok(error);
  assert.equal(log.filter((s) => s === 'COMMIT').length, 0);
  assert.equal(log.filter((s) => s === 'ROLLBACK').length, 1);
});

test('machine lines are copied with one multi-row INSERT carrying every line in order', async () => {
  const { error, calls } = await approve({ lines: 4 });
  assert.ifError(error);
  const inserts = calls.filter((c) => /^INSERT INTO production_report_machine_lines/.test(c.sql));
  assert.equal(inserts.length, 1);
  const params = inserts[0].params;
  // 23 columns per approved machine line, including participation interval (legacy exclude_kqd_from_tt is not copied).
  assert.doesNotMatch(inserts[0].sql, /exclude_kqd/);
  assert.equal(params.length, 4 * 23);
  const codes = [0, 1, 2, 3].map((i) => params[i * 23 + 3]);
  assert.deepEqual(codes, ['M05', 'M06', 'M07', 'M11']);
  assert.deepEqual([0, 1, 2, 3].map((i) => params[i * 23 + 9]), ['CGYX-AUTO', 'C5770-AUTO', 'CGYX-AUTO', 'C5770-AUTO']);
});

test('machine defects are attached to the approved line that matches their temp line', async () => {
  const defectsByLine = {
    101: [{ defect_type_id: 1, defect_code: 'A', defect_name: 'A', quantity: 3 }],
    103: [{ defect_type_id: 2, defect_code: 'B', defect_name: 'B', quantity: 5 }, { defect_type_id: 3, defect_code: 'C', defect_name: 'C', quantity: 7 }],
  };
  const { error, calls } = await approve({ lines: 4, defectsByLine });
  assert.ifError(error);
  const insert = calls.find((c) => /^INSERT INTO production_report_machine_defects/.test(c.sql));
  assert.ok(insert);
  const p = insert.params; // groups of 5: machine_line_id, defect_type_id, code, name, quantity
  assert.deepEqual([p[0], p[1], p[4]], [1101, 1, 3]);
  assert.deepEqual([p[5], p[6], p[9]], [1103, 2, 5]);
  assert.deepEqual([p[10], p[11], p[14]], [1103, 3, 7]);
});

test('copied lines that do not match the source fail closed (rollback, no commit)', async () => {
  const { error, log } = await approve({ lines: 4, tamperApproved: true });
  assert.ok(error);
  assert.equal(error.code, 'APPROVED_MACHINE_LINES_COPY_MISMATCH');
  assert.equal(log.filter((s) => s === 'COMMIT').length, 0);
  assert.equal(log.filter((s) => s === 'ROLLBACK').length, 1);
});

test('legacy event matching and links stay inside the approval transaction and the subrequest cap', async () => {
  const { error, calls } = await approve({ lines: 4, withEvents: false });
  assert.ifError(error);
  const begin = calls.findIndex((entry) => entry.sql === 'BEGIN');
  const commit = calls.findIndex((entry) => entry.sql === 'COMMIT');
  assert.ok(begin >= 0 && commit > begin);
  assert.ok(calls.length + CONTROLLER_ALLOWANCE <= WORKER_FREE_LIMIT, `legacy approval statements=${calls.length}`);
  assert.equal(calls.slice(0, begin).filter((entry) => /FROM machine_production_events/.test(entry.sql)).length, 0);
  const transaction = calls.slice(begin, commit);
  const candidateReads = transaction.filter((entry) => /FROM machine_production_events e WHERE status='approved'/.test(entry.sql));
  assert.equal(candidateReads.length, 1);
  const claims = transaction.filter((entry) => /FROM machine_production_events e WHERE e.id=\? AND e.status='approved' FOR UPDATE/.test(entry.sql));
  assert.deepEqual(claims.map(entry => entry.params), [[300], [301], [302], [303]]);
  const links = transaction.filter((entry) => /^UPDATE production_temp_machine_lines SET machine_event_id=/.test(entry.sql));
  assert.deepEqual(links.map(entry => entry.params), [[300, 100, 900001], [301, 101, 900001], [302, 102, 900001], [303, 103, 900001]]);
});

test('failed final approval transition rolls back inserted approved report and machine lines', async () => {
  const { error, log } = await approve({ lines: 4, staleFinalTransition: true });
  assert.ok(error);
  assert.equal(error.status, 409);
  assert.equal(error.code, 'APPROVAL_SELECTION_STALE');
  assert.equal(log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(log.filter((entry) => entry === 'ROLLBACK').length, 1);
  assert.ok(log.some((entry) => /^INSERT INTO production_reports /.test(entry)));
  assert.ok(log.some((entry) => /^INSERT INTO production_report_machine_lines/.test(entry)));
});


// Phase 2.2: fault-injection coverage for each approval write stage.
// The mocked SQL connection tracks command order; this is not a live TiDB test.
test('mid-transaction approval write failures roll back without committing', async (t) => {
  const defectsByLine = {
    100: [{ defect_type_id: 1, defect_code: 'NG-A', defect_name: 'NG A', quantity: 1 }],
  };
  const stages = [
    ['official report', /^INSERT INTO production_reports\s*\(/],
    ['report NG', /^INSERT INTO production_report_defects\s*\(/],
    ['report deductions', /^INSERT INTO production_report_deductions\s*\(/],
    ['machine lines', /^INSERT INTO production_report_machine_lines\s*\(/],
    ['machine NG', /^INSERT INTO production_report_machine_defects\s*\(/],
    ['legacy approved snapshot', /^INSERT INTO production_report_snapshots\s*\(/],
    ['approved version/audit snapshot', /^INSERT INTO report_versions\s*\(/],
    ['final temp status', /^UPDATE production_reports_temp SET status='approved'/],
    ['approval activity log', /^INSERT INTO activity_logs\s*\(/],
  ];
  for (const [stage, failOn] of stages) {
    await t.test(stage, async () => {
      const { error, log, calls } = await approve({ lines: 4, defectsByLine, failOn });
      assert.ok(calls.some((entry) => failOn.test(entry.sql)), `Fault target not reached: ${stage}`);
      assert.ok(error, `Approval should fail: ${stage}`);
      assert.equal(log.filter((entry) => entry === 'COMMIT').length, 0, `Unexpected commit: ${stage}`);
      assert.equal(log.filter((entry) => entry === 'ROLLBACK').length, 1, `Missing rollback: ${stage}`);
      assert.ok(log.indexOf('ROLLBACK') > log.findIndex((entry) => failOn.test(entry)), `Rollback must follow failed SQL: ${stage}`);
    });
  }
});

// Sequential replay is a deterministic mock of a later request observing a
// committed approval. It is NOT a parallel-transaction or live TiDB race test.
test('replaying approval after another reviewer committed returns 409 without duplicate writes', async () => {
  const sharedApprovalState = { approved: false };
  const first = await approve({ lines: 4, sharedApprovalState });
  assert.ifError(first.error);
  assert.equal(first.result.count, 1);
  assert.equal(first.log.filter((entry) => entry === 'COMMIT').length, 1);
  assert.equal(sharedApprovalState.approved, true);

  const second = await approve({ lines: 4, sharedApprovalState });
  assert.ok(second.error);
  assert.equal(second.error.status, 409);
  assert.equal(second.error.code, 'APPROVAL_SELECTION_STALE');
  assert.equal(second.log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(second.log.filter((entry) => entry === 'ROLLBACK').length, 1);
  assert.equal(second.log.filter((entry) => /^INSERT INTO production_reports /.test(entry)).length, 0);
  assert.equal(second.log.filter((entry) => /^INSERT INTO production_report_machine_lines/.test(entry)).length, 0);
});

// Two approval requests use independent mock connections but contend for the
// same atomic status-transition claim. This is an in-memory CAS simulation,
// NOT a verification of TiDB transaction isolation or row locking.
test('overlapping reviewer approvals allow only one guarded transition and commit', async () => {
  const sharedApprovalState = { approved: false, claimed: false };
  // Build both dependency graphs before either async request starts. Building
  // inside Promise.all would mutate Node's require.cache while the other
  // request is already running, potentially reusing the wrong fake DB.
  const firstContext = build({ lines: 4, sharedApprovalState });
  const secondContext = build({ lines: 4, sharedApprovalState });
  assert.notStrictEqual(firstContext.Review, secondContext.Review);
  assert.notStrictEqual(firstContext.calls, secondContext.calls);
  const [first, second] = await Promise.all([
    approve(null, firstContext),
    approve(null, secondContext),
  ]);
  const outcomes = [first, second];
  const winners = outcomes.filter((entry) => !entry.error);
  const losers = outcomes.filter((entry) => entry.error);
  assert.equal(winners.length, 1, 'exactly one reviewer must succeed');
  assert.equal(losers.length, 1, 'the other reviewer must be rejected');
  assert.equal(winners[0].result.count, 1);
  assert.ok(first.calls.some((entry) => entry.sql === 'BEGIN'));
  assert.ok(second.calls.some((entry) => entry.sql === 'BEGIN'));
  assert.notStrictEqual(first.calls, second.calls);
  assert.equal(losers[0].error.status, 409);
  assert.equal(losers[0].error.code, 'APPROVAL_SELECTION_STALE');
  assert.equal(outcomes.reduce((sum, entry) => sum + entry.log.filter((line) => line === 'COMMIT').length, 0), 1);
  assert.equal(losers[0].log.filter((line) => line === 'ROLLBACK').length, 1);
  assert.equal(sharedApprovalState.approved, true);
  assert.equal(sharedApprovalState.claimed, false);
});

// A stale UI timestamp must fail before any approved-report writes. This is
// an optimistic version check in the model, not a live isolation test.
test('stale expected_updated_at rejects before any approved-report writes', async () => {
  const { error, log } = await approve({
    lines: 4,
    targets: [{ id: 900001, expected_updated_at: '2026-10-19T09:00:00.000Z' }],
  });
  assert.ok(error);
  assert.equal(error.status, 409);
  assert.equal(error.code, 'TEMP_REPORT_VERSION_CONFLICT');
  assert.equal(log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(log.filter((entry) => entry === 'ROLLBACK').length, 1);
  assert.equal(log.filter((entry) => /^INSERT INTO production_reports /.test(entry)).length, 0);
});

test('matching expected_updated_at allows approval and exactly one commit', async () => {
  const { result, error, log } = await approve({
    lines: 4,
    targets: [{ id: 900001, expected_updated_at: '2026-10-19T10:00:00.000Z' }],
  });
  assert.ifError(error);
  assert.equal(result.count, 1);
  assert.equal(log.filter((entry) => entry === 'COMMIT').length, 1);
  assert.equal(log.filter((entry) => entry === 'ROLLBACK').length, 0);
});

test('failure after claiming temp status releases mock claim and a later retry succeeds', async () => {
  const sharedApprovalState = { approved: false, claimed: false };
  const failed = await approve({
    lines: 4,
    sharedApprovalState,
    failOn: /^INSERT INTO activity_logs\s*\(/,
  });
  assert.ok(failed.error);
  assert.ok(failed.calls.some((entry) => /^UPDATE production_reports_temp SET status='approved'/.test(entry.sql)));
  assert.ok(failed.calls.some((entry) => /^INSERT INTO activity_logs\s*\(/.test(entry.sql)));
  assert.equal(failed.log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(failed.log.filter((entry) => entry === 'ROLLBACK').length, 1);
  assert.deepEqual(sharedApprovalState, { approved: false, claimed: false });

  const retried = await approve({ lines: 4, sharedApprovalState });
  assert.ifError(retried.error);
  assert.equal(retried.result.count, 1);
  assert.equal(retried.log.filter((entry) => entry === 'COMMIT').length, 1);
  assert.deepEqual(sharedApprovalState, { approved: true, claimed: false });

  const duplicate = await approve({ lines: 4, sharedApprovalState });
  assert.ok(duplicate.error);
  assert.equal(duplicate.error.status, 409);
  assert.equal(duplicate.error.code, 'APPROVAL_SELECTION_STALE');
  assert.equal(duplicate.log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(duplicate.log.filter((entry) => entry === 'ROLLBACK').length, 1);
});

test('failed guarded status transition never creates a committed approval', async () => {
  const sharedApprovalState = { approved: false, claimed: false };
  const first = await approve({ lines: 4, sharedApprovalState, staleFinalTransition: true });
  assert.ok(first.error);
  assert.equal(first.error.code, 'APPROVAL_SELECTION_STALE');
  assert.equal(first.log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(first.log.filter((entry) => entry === 'ROLLBACK').length, 1);
  assert.deepEqual(sharedApprovalState, { approved: false, claimed: false });
  const second = await approve({ lines: 4, sharedApprovalState });
  assert.ifError(second.error);
  assert.equal(second.result.count, 1);
  assert.equal(second.log.filter((entry) => entry === 'COMMIT').length, 1);
});

// Every failed write stage must leave the shared mock transaction claim free.
// Follow each failure with a successful retry and then a rejected duplicate.
// This tests the transaction control flow without asserting real DB isolation.
test('approval write-stage rollback permits exactly one later successful retry', async (t) => {
  const defectsByLine = {
    100: [{ defect_type_id: 1, defect_code: 'NG-A', defect_name: 'NG A', quantity: 1 }],
  };
  const stages = [
    ['official report', /^INSERT INTO production_reports\s*\(/],
    ['report NG', /^INSERT INTO production_report_defects\s*\(/],
    ['report deductions', /^INSERT INTO production_report_deductions\s*\(/],
    ['machine lines', /^INSERT INTO production_report_machine_lines\s*\(/],
    ['machine NG', /^INSERT INTO production_report_machine_defects\s*\(/],
    ['legacy snapshot', /^INSERT INTO production_report_snapshots\s*\(/],
    ['approved version', /^INSERT INTO report_versions\s*\(/],
    ['final status', /^UPDATE production_reports_temp SET status='approved'/],
    ['activity log', /^INSERT INTO activity_logs\s*\(/],
  ];
  for (const [stage, failOn] of stages) {
    await t.test(stage, async () => {
      const sharedApprovalState = { approved: false, claimed: false };
      const failed = await approve({ lines: 4, defectsByLine, failOn, sharedApprovalState });
      assert.ok(failed.error, `expected failure at ${stage}`);
      assert.ok(failed.calls.some((entry) => failOn.test(entry.sql)), `stage not reached: ${stage}`);
      assert.equal(failed.log.filter((entry) => entry === 'COMMIT').length, 0);
      assert.equal(failed.log.filter((entry) => entry === 'ROLLBACK').length, 1);
      assert.deepEqual(sharedApprovalState, { approved: false, claimed: false });

      const retry = await approve({ lines: 4, defectsByLine, sharedApprovalState });
      assert.ifError(retry.error);
      assert.equal(retry.result.count, 1);
      assert.equal(retry.log.filter((entry) => entry === 'COMMIT').length, 1);
      assert.deepEqual(sharedApprovalState, { approved: true, claimed: false });

      const duplicate = await approve({ lines: 4, defectsByLine, sharedApprovalState });
      assert.ok(duplicate.error);
      assert.equal(duplicate.error.status, 409);
      assert.equal(duplicate.error.code, 'APPROVAL_SELECTION_STALE');
      assert.equal(duplicate.log.filter((entry) => entry === 'COMMIT').length, 0);
      assert.equal(duplicate.log.filter((entry) => entry === 'ROLLBACK').length, 1);
      assert.equal(duplicate.log.filter((entry) => /^INSERT INTO production_reports /.test(entry)).length, 0);
    });
  }
});

test('commit callback failure is surfaced and triggers rollback without reporting success', async () => {
  const sharedApprovalState = { approved: false, claimed: false };
  const commitError = Object.assign(new Error('simulated commit rejection'), { code: 'ER_COMMIT_FAKE' });
  const { error, log, calls } = await approve({ lines: 4, sharedApprovalState, commitError });
  assert.equal(error, commitError);
  assert.equal(log.filter((entry) => entry === 'COMMIT').length, 1);
  assert.equal(log.filter((entry) => entry === 'ROLLBACK').length, 1);
  assert.ok(calls.some((entry) => /^UPDATE production_reports_temp SET status='approved'/.test(entry.sql)));
  assert.deepEqual(sharedApprovalState, { approved: false, claimed: false });
});

test('rollback callback failure preserves original approval error and attaches rollbackError', async () => {
  const rollbackError = Object.assign(new Error('simulated rollback failure'), { code: 'ER_ROLLBACK_FAKE' });
  const { error, log } = await approve({
    lines: 4,
    failOn: /^INSERT INTO production_reports\s*\(/,
    rollbackError,
  });
  assert.ok(error);
  assert.equal(error.message, 'boom');
  assert.equal(error.code, 'ER_FAKE');
  assert.equal(error.rollbackError, rollbackError);
  assert.equal(log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(log.filter((entry) => entry === 'ROLLBACK').length, 1);
});

test('batch approval with a missing selected report fails atomically before approved writes', async () => {
  const { error, log } = await approve({
    lines: 4,
    targets: [{ id: 900001 }, { id: 900002 }],
  });
  assert.ok(error);
  assert.equal(error.status, 409);
  assert.equal(error.code, 'APPROVAL_SELECTION_STALE');
  assert.deepEqual(error.details?.missing_ids, [900002]);
  assert.equal(log.filter((line) => line === 'COMMIT').length, 0);
  assert.equal(log.filter((line) => line === 'ROLLBACK').length, 1);
  assert.equal(log.filter((line) => /^INSERT INTO production_reports /.test(line)).length, 0);
  assert.equal(log.filter((line) => /^INSERT INTO production_report_machine_lines/.test(line)).length, 0);
});

test('batch approval with one stale timestamp fails before writing any selected report', async () => {
  const rows = [
    { id: 900001, worker_id: 7, updated_at: new Date('2026-10-19T10:00:00Z') },
    { id: 900002, worker_id: 7, updated_at: new Date('2026-10-19T10:30:00Z') },
  ];
  const { error, log } = await approve({
    lines: 4,
    reportRows: rows,
    targets: [
      { id: 900001, expected_updated_at: '2026-10-19T10:00:00.000Z' },
      { id: 900002, expected_updated_at: '2026-10-19T10:00:00.000Z' },
    ],
  });
  assert.ok(error);
  assert.equal(error.status, 409);
  assert.equal(error.code, 'TEMP_REPORT_VERSION_CONFLICT');
  assert.equal(log.filter((line) => line === 'COMMIT').length, 0);
  assert.equal(log.filter((line) => line === 'ROLLBACK').length, 1);
  assert.equal(log.filter((line) => /^INSERT INTO production_reports /.test(line)).length, 0);
});

test('batch approval rejects a report that became approved before selection', async () => {
  const sharedApprovalState = { approved: true, claimed: false };
  const { error, log } = await approve({
    lines: 4,
    sharedApprovalState,
    targets: [{ id: 900001 }, { id: 900002 }],
  });
  assert.ok(error);
  assert.equal(error.status, 409);
  assert.equal(error.code, 'APPROVAL_SELECTION_STALE');
  assert.equal(log.filter((line) => line === 'COMMIT').length, 0);
  assert.equal(log.filter((line) => line === 'ROLLBACK').length, 1);
  assert.equal(log.filter((line) => /^INSERT INTO production_reports /.test(line)).length, 0);
});

test('edit during approval invalidates final version compare-and-swap and rolls back', async () => {
  const sharedApprovalState = { approved: false, claimed: false };
  const { error, log, calls } = await approve({
    lines: 4,
    sharedApprovalState,
    editBeforeFinal: true,
  });
  assert.ok(error);
  assert.equal(error.status, 409);
  assert.equal(error.code, 'APPROVAL_SELECTION_STALE');
  const transition = calls.find((entry) => /^UPDATE production_reports_temp SET status='approved'/.test(entry.sql));
  assert.ok(transition);
  assert.match(transition.sql, /AND updated_at=\?/);
  assert.equal(transition.params[1], 900001);
  assert.equal(new Date(transition.params[2]).toISOString(), '2026-10-19T10:00:00.000Z');
  assert.equal(log.filter((entry) => entry === 'COMMIT').length, 0);
  assert.equal(log.filter((entry) => entry === 'ROLLBACK').length, 1);
  assert.deepEqual(sharedApprovalState, { approved: false, claimed: false });
});

test('final approval version predicate uses selected row even when UI timestamp is absent', async () => {
  const { result, error, calls } = await approve({ lines: 4 });
  assert.ifError(error);
  assert.equal(result.count, 1);
  const transition = calls.find((entry) => /^UPDATE production_reports_temp SET status='approved'/.test(entry.sql));
  assert.ok(transition);
  assert.match(transition.sql, /AND updated_at=\?/);
  assert.equal(new Date(transition.params[2]).toISOString(), '2026-10-19T10:00:00.000Z');
});
