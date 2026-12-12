const db = require('../config/db');

const query = (sql, params = []) => new Promise((resolve, reject) => {
  db.query(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

function monthRange(yearMonth) {
  const [year, month] = String(yearMonth).split('-').map(Number);
  const start = `${yearMonth}-01`;
  const nextDate = new Date(year, month, 1);
  const next = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-01`;
  return { start, next };
}

function resolveVolumeLimit(value, fallback, minimum) {
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit > 0 ? Math.max(limit, minimum) : fallback;
}

async function assertReportVolume({ yearMonth, processIds = [], perProcess = false }) {
  const ids = [...new Set(processIds.map(Number).filter(Number.isInteger))];
  if (!ids.length) return { monthlyCount: 0, maxDailyCount: 0 };
  const { start, next } = monthRange(yearMonth);
  const placeholders = ids.map(() => '?').join(',');
  const maxMonthly = resolveVolumeLimit(process.env.EXCEL_MAX_REPORTS_PER_MONTH, 5000, 100);
  const maxDaily = resolveVolumeLimit(process.env.EXCEL_MAX_REPORTS_PER_DAY, 350, 20);
  const params = [start, next, ...ids];
  // A company export combines independent process workbooks. Preserve a hard
  // aggregate bound as well as the existing per-workbook safety limits.
  if (perProcess && ids.length > 1) {
    const daily = await query(`SELECT pr.process_id, DATE(pr.work_date) AS work_date, COUNT(*) AS total
      FROM production_reports pr
      WHERE pr.status='approved'
        AND NOT EXISTS (SELECT 1 FROM production_reports split_child
          WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR))
        AND pr.work_date>=? AND pr.work_date<? AND pr.process_id IN (${placeholders})
      GROUP BY pr.process_id, DATE(pr.work_date)`, params);
    const byProcess = new Map();
    const byDate = new Map();
    let monthlyCount = 0;
    for (const row of daily) {
      const count = Number(row.total);
      const id = Number(row.process_id);
      const date = String(row.work_date);
      monthlyCount += count;
      byProcess.set(id, (byProcess.get(id) || 0) + count);
      byDate.set(date, (byDate.get(date) || 0) + count);
      if (count > maxDaily) throw volumeError('EXCEL_DAY_LIMIT', `Công đoạn ${id} có ${count} báo cáo trong ngày, vượt giới hạn ${maxDaily}.`);
    }
    for (const [id, count] of byProcess) if (count > maxMonthly) throw volumeError('EXCEL_MONTH_LIMIT', `Công đoạn ${id} có ${count} báo cáo trong tháng, vượt giới hạn ${maxMonthly}.`);
    // Do not multiply the monthly budget by the number of processes: the
    // JSON response and Worker memory are still shared across workbooks.
    if (monthlyCount > maxMonthly) throw volumeError('EXCEL_MONTH_LIMIT', `Tổng ${monthlyCount} báo cáo vượt giới hạn ${maxMonthly}. Hãy chia nhỏ công đoạn xuất.`);
    return { monthlyCount, maxDailyCount: Math.max(0, ...byDate.values()) };
  }
  const [peakDay] = await query(
    `SELECT daily.work_date, daily.total, SUM(daily.total) OVER () AS monthly_total
       FROM (
         SELECT DATE(pr.work_date) AS work_date, COUNT(*) AS total
           FROM production_reports pr
          WHERE pr.status='approved'
            AND NOT EXISTS (
              SELECT 1 FROM production_reports split_child
               WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(pr.id AS CHAR)
            )
            AND pr.work_date>=? AND pr.work_date<? AND pr.process_id IN (${placeholders})
          GROUP BY DATE(pr.work_date)
       ) daily
      ORDER BY daily.total DESC
      LIMIT 1`,
    params
  );
  const monthlyCount = Number(peakDay?.monthly_total || 0);
  const maxDailyCount = Number(peakDay?.total || 0);
  if (monthlyCount > maxMonthly) {
    const error = new Error(`Tháng có ${monthlyCount} báo cáo, vượt giới hạn ${maxMonthly}. Hãy chia nhỏ dữ liệu xuất.`);
    error.statusCode = 413; error.code = 'EXCEL_MONTH_LIMIT'; throw error;
  }
  if (maxDailyCount > maxDaily) {
    const error = new Error(`Ngày ${String(peakDay?.work_date || '').slice(0,10)} có ${maxDailyCount} báo cáo, vượt giới hạn ${maxDaily}.`);
    error.statusCode = 413; error.code = 'EXCEL_DAY_LIMIT'; throw error;
  }
  return { monthlyCount, maxDailyCount };
}

function volumeError(code, message) {
  return Object.assign(new Error(message), { statusCode: 413, code });
}

function chunkArray(values, size = 400) {
  const safeSize = Math.min(500, Math.max(100, Number(size) || 400));
  const chunks = [];
  for (let i = 0; i < values.length; i += safeSize) chunks.push(values.slice(i, i + safeSize));
  return chunks;
}

module.exports = { assertReportVolume, chunkArray, monthRange, resolveVolumeLimit };
