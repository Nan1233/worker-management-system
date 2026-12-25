'use strict';

const db = require('../config/db');
const { buildSx3MonthlySummaries } = require('../services/sx3MonthlySummary');
const { buildMaiDoMonthlySummaries } = require('../services/maiDoMonthlySummary');
const { buildGcMonthlyScoreSummaries, buildGcMachineMonthlySummaries } = require('../services/gcMonthlyScoreSummary');
const { loadGcMonthlyMachineAccounting, gcMonthlyWorkerProjection } = require('../services/gcMonthlyAccountingData');
const { getActorProcessScope, scopeSql } = require('../services/processAuthorizationService');

const clampInt = (value, fallback, min, max) => {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const normalizeDate = (value, fallback) => {
  const text = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : fallback;
};

const appendTokenizedSearch = (where, params, rawSearch, fields) => {
  const tokens = String(rawSearch || '').trim().split(/\s+/).filter(Boolean).slice(0, 12);
  if (!tokens.length) return;
  const predicate = `(${fields.map((field) => `CAST(${field} AS CHAR) COLLATE utf8mb4_general_ci LIKE ?`).join(' OR ')})`;
  for (const token of tokens) {
    const q = `%${token}%`;
    where.push(predicate);
    params.push(...fields.map(() => q));
  }
};

exports.getApprovedReports = async (req, res) => {
  try {
    const page = clampInt(req.query?.page, 1, 1, 100000);
    const pageSize = clampInt(req.query?.page_size ?? req.query?.pageSize, 20, 1, 100);
    const offset = (page - 1) * pageSize;
    const dateFrom = normalizeDate(req.query?.date_from ?? req.query?.dateFrom, '0001-01-01');
    const dateTo = normalizeDate(req.query?.date_to ?? req.query?.dateTo, '9999-12-31');
    const processId = req.query?.process_id ?? req.query?.processId;
    const processName = String(req.query?.process_name ?? req.query?.processName ?? '').trim().slice(0, 120);
    const shift = String(req.query?.shift ?? '').trim().slice(0, 20);
    const search = String(req.query?.search ?? '').trim().slice(0, 120);

    if (dateFrom > dateTo) {
      return res.status(400).json({ success: false, code: 'INVALID_DATE_RANGE', message: 'Khoảng ngày báo cáo không hợp lệ' });
    }

    const scope = await getActorProcessScope(req.user);
    const scoped = scopeSql(scope, 'pr.process_id');
    const where = [
      "LOWER(TRIM(COALESCE(pr.status,'')))='approved'",
      "NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))",
      'pr.work_date >= ?',
      'pr.work_date <= ?',
    ];
    const params = [dateFrom, dateTo];

    if (processId !== undefined && processId !== null && String(processId).trim() !== '') {
      const id = Number(processId);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ success: false, code: 'INVALID_PROCESS_ID', message: 'Công đoạn không hợp lệ' });
      where.push('pr.process_id=?');
      params.push(id);
    }
    if (processName) {
      where.push('p.process_name=?');
      params.push(processName);
    }
    if (shift) {
      where.push('pr.shift=?');
      params.push(shift);
    }
    if (search) {
      appendTokenizedSearch(where, params, search, [
        'w.worker_code',
        'u.full_name',
        'pr.machine_no',
        'pr.product_name',
        'p.process_name',
      ]);
    }
    if (scoped.clause) {
      where.push(scoped.clause.replace(/^\s*AND\s+/i, ''));
      params.push(...scoped.params);
    }

    // TEST production_reports does not persist tt_dinh_muc. Derive the output
    // from persisted standard/time snapshots or machine lines without schema writes.
    const whereSql = where.join(' AND ');

    if (String(req.query?.monthly_worker_summary ?? '') === '1') {
      const start = Date.parse(dateFrom + 'T00:00:00Z');
      const end = Date.parse(dateTo + 'T00:00:00Z');
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 30 * 86400000) {
        return res.status(400).json({ success: false, code: 'INVALID_DATE_RANGE', message: 'Chỉ tổng hợp tối đa 31 ngày' });
      }
      const [rows] = await db.promise().query(
        `SELECT pr.*, DATE_FORMAT(pr.work_date,'%Y-%m-%d') AS work_date, w.worker_code, p.process_code, pr.actual_time AS sx3_saved_actual_time, pr.standard_output AS sx3_saved_standard_output,
              ${gcMonthlyWorkerProjection('pr')},
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN COALESCE(NULLIF(pr.actual_time,0),(
                  SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0)))
                    FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                ),0)
                ELSE pr.actual_time
              END AS actual_time,
              CASE
                WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN (SELECT CASE WHEN COUNT(ml.maximum_output)=COUNT(*) THEN SUM(ml.maximum_output) END FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN COALESCE(NULLIF((GREATEST(0,COALESCE(pr.standard_output,0))*GREATEST(0,COALESCE(pr.actual_time,0))),0),(
                  SELECT SUM(
                    GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))
                    * GREATEST(0,COALESCE(ml.standard_output,0))
                  )
                    FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                ),0)
                ELSE GREATEST(0,COALESCE(pr.standard_output,0))*GREATEST(0,COALESCE(pr.actual_time,0))
              END AS tt_dinh_muc,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                 AND COALESCE(pr.standard_output,0)=0
                THEN COALESCE((
                  SELECT SUM(
                           GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))
                           * GREATEST(0,COALESCE(ml.standard_output,0))
                         )
                         / NULLIF(SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))),0)
                    FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                ),0)
                ELSE pr.standard_output
              END AS standard_output
         FROM production_reports pr
         LEFT JOIN workers w ON pr.worker_id=w.id
         LEFT JOIN users u ON w.user_id=u.id
         LEFT JOIN processes p ON pr.process_id=p.id
         LEFT JOIN gc_worker_report_groups g ON UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND g.worker_id=pr.worker_id AND g.process_id=pr.process_id AND g.work_date=pr.work_date AND g.shift=pr.shift AND g.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(pr.extra_data,'$.gc_group_request_id'))
         WHERE ${whereSql}`, params);
      const savedRows = rows.map(row => ({ ...row, actual_time: row.sx3_saved_actual_time, standard_output: row.sx3_saved_standard_output }));
      const maiDoSummaries = buildMaiDoMonthlySummaries(savedRows);
      const {gcMachineReports, machineEventsById} = await loadGcMonthlyMachineAccounting(db, savedRows);
      const gcWorkerSummaries = buildGcMonthlyScoreSummaries(savedRows);
      const gcMachineSummaries = buildGcMachineMonthlySummaries(gcMachineReports, machineEventsById);
      const totals = new Map();
      for (const report of rows) {
        // GC worker attendance and completion are authoritative in gcWorkerSummaries;
        // do not use the legacy machine-line-adjusted report hours in this aggregate.
        if (['MAI', 'DO', 'GC'].includes(String(report.process_code || '').trim().toUpperCase())) continue;
        const code = String(report.worker_code || '').trim();
        const hours = Number(report.actual_time ?? report.actual_hours ?? 0);
        if (!code || !Number.isFinite(hours) || hours <= 0) continue;
        const standard = Number(report.standard_output ?? report.target_output ?? 0);
        const actual = Number(report.actual_output ?? ((report.tt_ok != null || report.tt_ng != null) ? Number(report.tt_ok ?? 0) + Number(report.tt_ng ?? 0) : report.tt ?? 0));
        const stored = report.tt_dinh_muc;
        const target = stored !== null && stored !== undefined && stored !== '' ? Number(stored) : standard > 0 ? standard * hours : 0;
        const raw = report.nang_suat_percent ?? report.nang_suat_percent_snapshot ?? report.productivity_percent;
        const parsed = raw !== null && raw !== undefined && raw !== '' ? Number(raw) : NaN;
        const percent = Number.isFinite(parsed) ? parsed : target > 0 ? actual / target * 100 : 0;
        if (!Number.isFinite(percent) || percent < 0) continue;
        const total = totals.get(code) || { weighted: 0, hours: 0 };
        total.weighted += percent * hours;
        total.hours += hours;
        totals.set(code, total);
      }
      // Keep the existing cross-process hours weighting; never sum unlike product quantities.
      for (const summary of maiDoSummaries) {
        const code = String(summary.worker_code || '').trim();
        const hours = summary.actual_time;
        const percent = summary.percent;
        if (!code) continue;
        const total = totals.get(code) || { weighted: 0, hours: 0 };
        if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(percent) || percent < 0) {
          total.incomplete = true;
          if (Number.isFinite(hours) && hours > 0) total.hours += hours;
          totals.set(code, total);
          continue;
        }
        if (hours === 0) continue;
        total.weighted += percent * hours;
        total.hours += hours;
        totals.set(code, total);
      }
      // Rejoin GC once per worker/month from the independent approved worker
      // accounting. Missing hours or productivity must not become zero percent.
      for (const summary of gcWorkerSummaries) {
        const code = String(summary.worker_code || '').trim();
        if (!code) continue;
        const hours = summary.worker_hours;
        const percent = summary.percent;
        const total = totals.get(code) || { weighted: 0, hours: 0 };
        if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(percent) || percent < 0) {
          total.incomplete = true;
          if (Number.isFinite(hours) && hours > 0) total.hours += hours;
          totals.set(code, total);
          continue;
        }
        if (hours === 0) continue;
        total.weighted += percent * hours;
        total.hours += hours;
        totals.set(code, total);
      }
      return res.json({ success: true, mai_do_monthly_summary: maiDoSummaries, gc_monthly_summary: gcWorkerSummaries, gc_machine_monthly_summary: gcMachineSummaries, common_process_monthly_summary: buildSx3MonthlySummaries(savedRows), data: Array.from(totals, ([worker_code, total]) => ({
        worker_code, percent: total.incomplete || total.hours <= 0 ? null : total.weighted / total.hours, hours: total.hours, incomplete: Boolean(total.incomplete)
      })) });
    }

    const [countRows] = await db.promise().query(
      `SELECT COUNT(*) AS total
         FROM production_reports pr
         LEFT JOIN workers w ON pr.worker_id=w.id
         LEFT JOIN users u ON w.user_id=u.id
         LEFT JOIN processes p ON pr.process_id=p.id
        WHERE ${whereSql}`,
      params,
    );

    if (String(req.query?.count_only ?? '') === '1' && String(req.query?.include_meta ?? '1') === '0') {
      const total = Number(countRows[0]?.total || 0);
      return res.json({ success: true, data: [], pagination: {
        page, page_size: pageSize, total, total_pages: Math.max(1, Math.ceil(total / pageSize))
      } });
    }

    const [dataRows] = await db.promise().query(
       `WITH selected AS (
           SELECT pr.id FROM production_reports pr
           LEFT JOIN workers w ON pr.worker_id=w.id
           LEFT JOIN users u ON w.user_id=u.id
           LEFT JOIN processes p ON pr.process_id=p.id
           WHERE ${whereSql}
           ORDER BY pr.work_date DESC, pr.id DESC
           LIMIT ${pageSize} OFFSET ${offset}
         ), ml_totals AS (
           SELECT ml.report_id, COUNT(*) AS line_count,
                  SUM(GREATEST(0,ml.machine_time_hours)) AS gross_hours,
                  SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))) AS net_hours,
                  SUM(GREATEST(0,COALESCE(ml.deduction_time_hours,0))) AS deduction_hours,
                  SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))*GREATEST(0,COALESCE(ml.standard_output,0))) AS target_output,
                  CASE WHEN COUNT(ml.maximum_output)=COUNT(*) THEN SUM(ml.maximum_output) END AS gc_target_output,
                  CASE WHEN COUNT(ml.actual_time_hours)=COUNT(*) THEN SUM(ml.actual_time_hours) END AS gc_actual_hours
             FROM production_report_machine_lines ml JOIN selected ON selected.id=ml.report_id
             GROUP BY ml.report_id
         )
         SELECT pr.*, p.process_name, w.worker_code, u.full_name,
              COALESCE(pr.training_percent_snapshot, w.training_percent, 100) AS training_percent,
              CASE
                WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND ml_totals.line_count > 0 THEN ml_totals.gross_hours
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND ml_totals.line_count > 0
                THEN COALESCE(NULLIF(pr.total_time,0),ml_totals.gross_hours,0)
                ELSE pr.total_time
              END AS total_time,
              CASE
                WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND ml_totals.line_count > 0 THEN ml_totals.gc_actual_hours
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND ml_totals.line_count > 0
                THEN COALESCE(NULLIF(pr.actual_time,0),ml_totals.net_hours,0)
                ELSE pr.actual_time
              END AS actual_time,
              CASE
                WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND ml_totals.line_count > 0 THEN ml_totals.deduction_hours
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND ml_totals.line_count > 0
                THEN COALESCE(NULLIF(pr.deduction_time,0),ml_totals.deduction_hours,0)
                ELSE pr.deduction_time
              END AS deduction_time,
              CASE
                WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE' AND ml_totals.line_count > 0 THEN ml_totals.gc_target_output
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND ml_totals.line_count > 0
                THEN COALESCE(NULLIF((GREATEST(0,COALESCE(pr.standard_output,0))*GREATEST(0,COALESCE(pr.actual_time,0))),0),ml_totals.target_output,0)
                ELSE GREATEST(0,COALESCE(pr.standard_output,0))*GREATEST(0,COALESCE(pr.actual_time,0))
              END AS tt_dinh_muc,
              CASE
                WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND ml_totals.line_count > 0 AND COALESCE(pr.standard_output,0)=0
                THEN ml_totals.gc_target_output / NULLIF(ml_totals.gc_actual_hours,0)
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND ml_totals.line_count > 0
                 AND COALESCE(pr.standard_output,0)=0
                THEN COALESCE((ml_totals.target_output / NULLIF(ml_totals.net_hours,0)),0)
                ELSE pr.standard_output
              END AS standard_output,
              COALESCE((SELECT COUNT(DISTINCT d.defect_type_id)
                          FROM production_report_defects d
                         WHERE d.report_id=pr.id AND d.quantity>0), 0) AS worker_ng_type_count,
              COALESCE((SELECT COUNT(DISTINCT md.defect_type_id)
                          FROM production_report_machine_lines ml
                          JOIN production_report_machine_defects md ON md.machine_line_id=ml.id
                         WHERE ml.report_id=pr.id AND md.quantity>0), 0) AS machine_ng_type_count
         FROM selected JOIN production_reports pr ON pr.id=selected.id
         LEFT JOIN ml_totals ON ml_totals.report_id=pr.id
         LEFT JOIN workers w ON pr.worker_id=w.id
         LEFT JOIN users u ON w.user_id=u.id
         LEFT JOIN processes p ON pr.process_id=p.id
        ORDER BY pr.work_date DESC, pr.id DESC`,
      params,
    );

    // Populate the process dropdown from ALL approved reports the actor may
    // view, not the 20 rows on the current page (nor the current date/shift).
    // The scope clause is mandatory so managers cannot discover other teams.
    let processes;
    if (String(req.query?.include_meta ?? '1') !== '0') {
      const [processRows] = await db.promise().query(
        `SELECT DISTINCT p.id, p.process_code, p.process_name
           FROM production_reports pr
           JOIN processes p ON p.id=pr.process_id
          WHERE LOWER(TRIM(COALESCE(pr.status,'')))='approved'
            AND NOT EXISTS (
              SELECT 1 FROM production_reports split_child
               WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id'))=CAST(pr.id AS CHAR)
            )${scoped.clause}
          ORDER BY p.process_name, p.id`,
        scoped.params,
      );
      processes = processRows || [];
    }

    const total = Number(countRows[0]?.total || 0);
    return res.json({
      success: true,
      data: (dataRows || []).map(row => ({ ...row, ng_defect_type_count: Number(row.worker_ng_type_count || 0) + Number(row.machine_ng_type_count || 0) })),
      ...(processes !== undefined ? { processes } : {}),
      pagination: {
        page,
        page_size: pageSize,
        total,
        total_pages: Math.max(1, Math.ceil(total / pageSize)),
      },
    });
  } catch (error) {
    if (error?.code === 'PROCESS_SCOPE_FORBIDDEN') {
      return res.status(403).json({ success: false, code: error.code, message: error.message });
    }
    console.error('GET MANAGER APPROVED REPORTS ERROR:', error);
    return res.status(500).json({
      success: false,
      code: 'APPROVED_REPORTS_QUERY_FAILED',
      message: 'Không thể tải báo cáo đã duyệt',
    });
  }
};