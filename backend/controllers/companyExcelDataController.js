const db = require('../config/db');
const { loadBulkCompanyReports, PROCESS_CODES } = require('../services/bulkCompanyExcelDataService');
const { getSettingsMapsForDates } = require('../services/formulaSettingsService');
const { attachSubmissionTimestamps: enrichCompanySubmissionTimestamps } = require('../services/companySubmissionTimestamps');
const { assertProcessesScope, getActorProcessScope } = require('../services/processAuthorizationService');

const inFlightByScope = new Map();
const cacheByScope = new Map();
const CACHE_TTL_MS = Math.max(0, Math.min(10_000, Number(process.env.COMPANY_DATA_CACHE_TTL_MS || 5_000)));
const MAX_CACHE_ENTRIES = 8;

function normalizeRole(actor) {
  return String(actor?.role || '').trim().toLowerCase();
}

async function getCompanyProcessIds(codes = PROCESS_CODES) {
  const placeholders = codes.map(() => '?').join(',');
  const [rows] = await db.promise().query(
    `SELECT id
       FROM processes
      WHERE UPPER(TRIM(process_code)) IN (${placeholders})
      ORDER BY id`,
    codes
  );
  return rows.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
}

async function assertCompanyDataScope(actor, codes = PROCESS_CODES) {
  if (!actor) return true;
  const scope = await getActorProcessScope(actor);
  if (scope.type === 'ALL') return true;
  const companyProcessIds = await getCompanyProcessIds(codes);
  await assertProcessesScope(actor, companyProcessIds, {
    action: 'COMPANY_DATA_READ'
  });
  return true;
}

function scopeCacheKey(yearMonth, actor, scope) {
  if (!actor || scope.type === 'ALL') return `${yearMonth}:ALL`;
  const ids = [...scope.processIds].sort((a, b) => a - b).join(',');
  return `${yearMonth}:LIMITED:${Number(actor?.id) || 'unknown'}:${ids}`;
}

async function attachSubmissionTimestamps(processData, codes = PROCESS_CODES) {
  return enrichCompanySubmissionTimestamps(
    processData, codes, (sql, params) => db.promise().query(sql, params).then(([rows]) => rows)
  );
}

async function buildCompanyData(yearMonth, actor, codes = PROCESS_CODES, options = {}) {
  await assertCompanyDataScope(actor, codes);
  const { processData, processIds, scope } = await loadBulkCompanyReports(yearMonth, actor, codes, options);
  await attachSubmissionTimestamps(processData, codes);

  const diagnostics = Object.fromEntries(codes.map((code) => {
    const data = processData[code] || {};
    return [code, {
      reports: Array.isArray(data.reports) ? data.reports.length : 0,
      deductionTypes: Array.isArray(data.deductionTypes) ? data.deductionTypes.length : 0,
      defectTypes: Array.isArray(data.defectTypes) ? data.defectTypes.length : 0,
      physicalMachineEvents: Array.isArray(data.physicalMachineEvents) ? data.physicalMachineEvents.length : 0
    }];
  }));

  const reportDates = [...new Set(
    codes.flatMap((code) => (processData[code]?.reports || [])
      .map((report) => String(report.work_date || '').slice(0, 10))
      .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))
  )].sort();

  const mapsByDate = await getSettingsMapsForDates([...reportDates, `${yearMonth}-01`]);

  // Keep the formula settings in the response, but do NOT calculate a
  // production snapshot for every report inside the Cloudflare Worker.
  // Desktop export already owns the calculation step and can perform it
  // locally without consuming the Worker CPU budget.
  for (const code of codes) {
    const data = processData[code];
    data.formulaSettingsByDate = Object.fromEntries(
      reportDates.map((date) => {
        const map = mapsByDate.get(date) || {};
        return [date, map[code] || map.GLOBAL || null];
      }).filter(([, settings]) => Boolean(settings))
    );
  }

  const formulaSettings = mapsByDate.get(`${yearMonth}-01`);

  if (process.env.KTC_DEBUG_EXPORTS === 'true') console.log('[KTC] Company Excel data loaded', {
    yearMonth,
    scope: scope.type,
    processIds,
    diagnostics,
    formulaSettingDates: reportDates.length
  });

  return {
    yearMonth,
    mode: 'SPLIT_MONTHLY_WORKBOOKS',
    expectedFileCount: codes.length + (codes.length === PROCESS_CODES.length ? 1 : 0),
    selectedProcessCodes: codes,
    partialProcessData: codes.length !== PROCESS_CODES.length,
    calculationContractVersion: 2,
    dataSource: 'tidb.production_reports.approved',
    sourceTables: [
      'production_reports',
      'production_report_deductions',
      'production_report_defects',
      'production_report_machine_lines',
      'machine_production_events',
      'machine_production_event_defects'
    ],
    processes: processData,
    formulaSettings,
    diagnostics,
    exportScope: scope.type
  };
}

async function getCompanyData(yearMonth, actor, codes = PROCESS_CODES) {
  const scope = actor
    ? await getActorProcessScope(actor)
    : { type: 'ALL', processIds: null };
  await assertCompanyDataScope(actor, codes);
  const key = scopeCacheKey(yearMonth, actor, scope) + ':' + [...codes].sort().join(',');

  const cached = cacheByScope.get(key);
  if (cached && Date.now() - cached.createdAt < CACHE_TTL_MS) return cached.data;

  // Workers cannot await I/O initiated by another incoming request.
  // Reuse only completed snapshots there; Node can coalesce concurrent reads.
  const isWorker = process.env.KTC_CLOUDFLARE_WORKER === 'true' || Boolean(globalThis.__KTC_CLOUDFLARE_WORKER);
  const running = isWorker ? null : inFlightByScope.get(key);
  if (running) return running;

  const task = buildCompanyData(yearMonth, actor, codes)
    .then((data) => {
      if (CACHE_TTL_MS > 0) {
        cacheByScope.set(key, { createdAt: Date.now(), data });
        while (cacheByScope.size > MAX_CACHE_ENTRIES) {
          const oldestKey = cacheByScope.keys().next().value;
          if (oldestKey === undefined) break;
          cacheByScope.delete(oldestKey);
        }
      }
      return data;
    })
    .finally(() => { if (!isWorker) inFlightByScope.delete(key); });

  if (!isWorker) inFlightByScope.set(key, task);
  return task;
}

exports.get = async (req, res) => {
  const selectedDate = String(req.query?.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
    return res.status(400).json({ success: false, message: 'Ngày xuất Excel không hợp lệ' });
  }

  const rawCodes = req.query?.process_codes;
  const codes = rawCodes === undefined ? PROCESS_CODES : [...new Set(String(rawCodes).split(',').map(code => code.trim().toUpperCase()))];
  if (!codes.length || codes.some(code => !PROCESS_CODES.includes(code))) return res.status(400).json({ success: false, message: 'Công đoạn xuất Excel không hợp lệ' });
  try {
    // Page requests must never fall through to the legacy cached full-month response.
    // Until a snapshot-bound query provider exists, fail closed rather than
    // returning inconsistent pages or accepting a client-supplied snapshot.
    const query = req.query || {};
    const paged = ['snapshotId', 'afterId', 'limit', 'page', 'snapshot_id', 'after_id', 'processCode', 'yearMonth'].some(key => Object.prototype.hasOwnProperty.call(query, key));
    if (paged) {
      if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
      await assertCompanyDataScope(req.user, codes);
      res.set('Cache-Control', 'no-store');
      return res.status(409).json({ success: false, code: 'COMPANY_EXPORT_SNAPSHOT_UNAVAILABLE', message: 'Snapshot phân trang chưa khả dụng' });
    }
    // Revalidation for segmented Desktop exports must not reuse an older cache snapshot.
    const data = req.query?.fresh === '1'
      ? await buildCompanyData(selectedDate.slice(0, 7), req.user, codes)
      : await getCompanyData(selectedDate.slice(0, 7), req.user, codes);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('[KTC] COMPANY_DATA_FAILED', {
      requestId: req.requestId || req.id || null,
      selectedDate,
      role: normalizeRole(req.user),
      code: error.code || null,
      message: error.message,
      stack: process.env.NODE_ENV === 'production' ? undefined : error.stack
    });
    return res.status(error.statusCode || error.status || 500).json({
      success: false,
      code: error.code || 'COMPANY_DATA_FAILED',
      message: error.message || 'Không thể tải dữ liệu Excel tháng'
    });
  }
};

exports._buildCompanyData = buildCompanyData;
exports._assertCompanyDataScope = assertCompanyDataScope;
exports._clearCompanyDataCache = () => {
  cacheByScope.clear();
  inFlightByScope.clear();
};
