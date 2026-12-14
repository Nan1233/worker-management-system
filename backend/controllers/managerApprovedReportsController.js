'use strict';

const db = require('../config/db');
const { buildMaiDoMonthlySummaries, buildInspectionMonthlySummaries, buildCommonProcessMonthlySummaries } = require('../services/maiDoMonthlySummary');
const { buildGcMonthlyScoreSummaries, buildGcMachineMonthlySummaries } = require('../services/gcMonthlyScoreSummary');
const { getActorProcessScope, scopeSql } = require('../services/processAuthorizationService');
const { getSettingsMapsForDates } = require('../services/formulaSettingsService');
const { normalizeDateKey } = require('../../shared/excelDateKey.cjs');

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

    const whereSql = where.join(' AND ');

    if (String(req.query?.monthly_worker_summary ?? '') === '1') {
      const start = Date.parse(dateFrom + 'T00:00:00Z');
      const end = Date.parse(dateTo + 'T00:00:00Z');
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 30 * 86400000) {
        return res.status(400).json({ success: false, code: 'INVALID_DATE_RANGE', message: 'Chỉ tổng hợp tối đa 31 ngày' });
      }
      const [rows] = await db.promise().query(
        `SELECT pr.*, w.worker_code, p.process_code,
              (SELECT SUM(CASE WHEN COALESCE(ml.machine_time_hours,0)>0 THEN COALESCE(NULLIF(GREATEST(0,COALESCE(ml.maximum_output,0)),0),GREATEST(0,COALESCE(ml.standard_output,0))*ml.machine_time_hours) ELSE 0 END) FROM production_report_machine_lines ml WHERE ml.report_id=pr.id) AS physical_capacity,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN CASE WHEN UPPER(COALESCE(p.process_code,''))='GC'
                  THEN COALESCE(NULLIF(pr.actual_time,0),GREATEST(0,
                    (SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)))
                       FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                    - COALESCE(pr.deduction_time,0)),0)
                  ELSE COALESCE(NULLIF(pr.actual_time,0),(
                    SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0)))
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0) END
                ELSE pr.actual_time
              END AS actual_time,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND UPPER(COALESCE(p.process_code,''))='GC'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN (SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)))
                        FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                ELSE pr.actual_time
              END AS worker_participation_hours,
              pr.deduction_time AS worker_deduction_snapshot,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                 AND COALESCE(pr.standard_output,0)=0
                THEN CASE WHEN UPPER(COALESCE(p.process_code,''))='GC'
                  THEN COALESCE((
                    SELECT SUM(
                             GREATEST(0,COALESCE(ml.machine_time_hours,0))
                             * GREATEST(0,COALESCE(ml.standard_output,0))
                           )
                           / NULLIF(SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0))),0)
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0)
                  ELSE COALESCE((
                    SELECT SUM(
                             GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))
                             * GREATEST(0,COALESCE(ml.standard_output,0))
                           )
                           / NULLIF(SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))),0)
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0) END
                ELSE pr.standard_output
              END AS standard_output
         FROM production_reports pr
         LEFT JOIN workers w ON pr.worker_id=w.id
         LEFT JOIN users u ON w.user_id=u.id
         LEFT JOIN processes p ON pr.process_id=p.id
         WHERE ${whereSql}`, params);
      const settingsByDate = await getSettingsMapsForDates(
        [...new Set(rows.map((report) => normalizeDateKey(report.work_date)).filter(Boolean))]
      );
      const totals = new Map();
      for (const report of rows) {
        const code = String(report.worker_code || '').trim();
        const hours = Number(report.actual_time ?? report.actual_hours ?? 0);
        if (!code || !Number.isFinite(hours) || hours <= 0) continue;
        const standard = Number(report.standard_output ?? report.target_output ?? 0);
        const actual = Number(report.actual_output ?? ((report.tt_ok != null || report.tt_ng != null) ? Number(report.tt_ok ?? 0) + Number(report.tt_ng ?? 0) : report.tt ?? 0));
        const processCode = String(report.process_code || '').trim().toUpperCase();
        const settings = settingsByDate.get(normalizeDateKey(report.work_date))?.[processCode]
          || settingsByDate.get(normalizeDateKey(report.work_date))?.GLOBAL;
        const applyTraining = !['CAN','EP'].includes(processCode) && (['K1','K2'].includes(processCode) || settings?.apply_training_percent !== false && Number(settings?.apply_training_percent) !== 0);
        const training = report.training_percent_snapshot == null || report.training_percent_snapshot === ''
          ? null : Number(report.training_percent_snapshot);
        if (!Number.isFinite(actual) || actual < 0 || !Number.isFinite(standard) || standard <= 0) continue;
        if (applyTraining && (!Number.isFinite(training) || training < 0 || training > 100)) continue;
        const factor = applyTraining ? training / 100 : 1;
        const target = standard * hours * factor;
        if (!Number.isFinite(target) || target <= 0) continue;
        const total = totals.get(code) || { actual: 0, planned: 0, hours: 0 };
        total.actual += actual;
        total.planned += target;
        total.hours += hours;
        totals.set(code, total);
      }
      const gcMachineReports = rows.filter((report) =>
        String(report.process_code || '').trim().toUpperCase() === 'GC'
        && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE'
      );
      const machineEventsById = new Map();
      if (gcMachineReports.length) {
        const reportIds = gcMachineReports.map((report) => Number(report.id)).filter((id) => Number.isSafeInteger(id) && id > 0);
        if (reportIds.length) {
          const placeholders = reportIds.map(() => '?').join(',');
          const [machineRows] = await db.promise().query(
            `SELECT ml.*, pe.id AS accounting_event_id,
                    pe.machine_time_hours AS accounting_event_hours,
                    pe.physical_deduction_hours AS accounting_event_deduction_hours
               FROM production_report_machine_lines ml
               LEFT JOIN machine_production_events pe ON pe.id=ml.machine_event_id
              WHERE ml.report_id IN (${placeholders})
              ORDER BY ml.report_id,ml.sort_order,ml.id`,
            reportIds,
          );
          const linesByReport = new Map();
          for (const machineRow of machineRows || []) {
            const reportId = Number(machineRow.report_id);
            const line = { ...machineRow };
            delete line.accounting_event_id;
            delete line.accounting_event_hours;
            delete line.accounting_event_deduction_hours;
            if (!linesByReport.has(reportId)) linesByReport.set(reportId, []);
            linesByReport.get(reportId).push(line);
            const eventId = Number(machineRow.accounting_event_id);
            if (Number.isSafeInteger(eventId) && eventId > 0) {
              machineEventsById.set(eventId, {
                id: eventId,
                machine_time_hours: machineRow.accounting_event_hours,
                physical_deduction_hours: machineRow.accounting_event_deduction_hours,
              });
            }
          }
          for (const report of gcMachineReports) report.machineLines = linesByReport.get(Number(report.id)) || [];
        }
      }
      return res.json({ success: true, data: Array.from(totals, ([worker_code, total]) => ({
        worker_code, actual_output: total.actual, planned_output: total.planned,
        percent: total.actual / total.planned * 100, hours: total.hours
      })), mai_do_monthly_summary: buildMaiDoMonthlySummaries(rows), gc_monthly_summary: buildGcMonthlyScoreSummaries(rows), gc_machine_monthly_summary: buildGcMachineMonthlySummaries(gcMachineReports, machineEventsById), inspection_monthly_summary: buildInspectionMonthlySummaries(rows), common_process_monthly_summary: buildCommonProcessMonthlySummaries(rows) });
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

    const [dataRows] = await db.promise().query(
      `SELECT pr.*, p.process_name, p.process_code, w.worker_code, u.full_name,
              COALESCE(pr.training_percent_snapshot, w.training_percent, 100) AS training_percent,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN COALESCE(NULLIF(pr.total_time,0),(
                  SELECT SUM(GREATEST(0,ml.machine_time_hours))
                    FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                ),0)
                ELSE pr.total_time
              END AS total_time,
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
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN COALESCE(NULLIF(pr.deduction_time,0),(
                  SELECT SUM(GREATEST(0,COALESCE(ml.deduction_time_hours,0)))
                    FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                ),0)
                ELSE pr.deduction_time
              END AS deduction_time,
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
              END AS standard_output,
              COALESCE((SELECT COUNT(DISTINCT d.defect_type_id)
                          FROM production_report_defects d
                         WHERE d.report_id=pr.id AND d.quantity>0), 0) AS worker_ng_type_count,
              COALESCE((SELECT COUNT(DISTINCT md.defect_type_id)
                          FROM production_report_machine_lines ml
                          JOIN production_report_machine_defects md ON md.machine_line_id=ml.id
                         WHERE ml.report_id=pr.id AND md.quantity>0), 0) AS machine_ng_type_count,
              COALESCE((SELECT COUNT(DISTINCT d.defect_type_id)
                          FROM production_report_defects d
                         WHERE d.report_id=pr.id AND d.quantity>0), 0)
              + COALESCE((SELECT COUNT(DISTINCT md.defect_type_id)
                            FROM production_report_machine_lines ml
                            JOIN production_report_machine_defects md ON md.machine_line_id=ml.id
                           WHERE ml.report_id=pr.id AND md.quantity>0), 0) AS ng_defect_type_count
         FROM production_reports pr
         LEFT JOIN workers w ON pr.worker_id=w.id
         LEFT JOIN users u ON w.user_id=u.id
         LEFT JOIN processes p ON pr.process_id=p.id
        WHERE ${whereSql}
        ORDER BY pr.work_date DESC, pr.id DESC
        LIMIT ${pageSize} OFFSET ${offset}`,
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
      data: dataRows || [],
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
