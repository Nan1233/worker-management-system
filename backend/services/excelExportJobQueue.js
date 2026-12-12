const store = require('./excelExportJobStore');
const manager = require('./excelExportJobManager');
let pumpTimer = null;
let pumping = false;
let scheduledAt = Infinity;

function schedule(delay = 25) {
  const due = Date.now() + delay;
  if (pumpTimer && scheduledAt <= due) return;
  clearTimeout(pumpTimer);
  scheduledAt = due;
  pumpTimer = setTimeout(() => {
    pumpTimer = null;
    scheduledAt = Infinity;
    pump().catch((e) => { console.error('EXCEL JOB PUMP ERROR:', e); schedule(5000); });
  }, delay);
  pumpTimer.unref?.();
}

async function enqueue(type, payload, options = {}) {
  const job = await store.create({ type, payload, requestedBy: options.requestedBy, maxAttempts: options.maxAttempts || 3 });
  schedule();
  return job;
}

async function pump() {
  if (pumping || manager.getActiveStatus()) { schedule(1000); return; }
  pumping = true;
  try {
    const next = await store.claimNextReady();
    if (!next) return;
    const heapBefore = process.memoryUsage().heapUsed;
    const started = Date.now();
    try {
      const result = await manager.run(next.type, next.payload, { externalJobId: next.id });
      const metrics = {
        heapBefore,
        heapAfter: process.memoryUsage().heapUsed,
        durationMs: Date.now() - started,
        reportCount: Number(result?.reportCount || 0),
        fileSize: Number(result?.fileSize || 0),
        ...(result?.metrics || {})
      };
      await store.complete(next.id, result, metrics);
    } catch (error) {
      await store.fail(next.id, error, Math.min(300000, 30000 * Math.max(1, next.attempts + 1)));
    }
  } finally {
    pumping = false;
    // A retry may be queued for a future time, so checking only ready jobs
    // would leave it stranded until another export request arrives.
    const delay = await store.nextQueuedDelay().catch(() => 5000);
    if (delay !== null) schedule(Math.max(1000, Math.min(60000, delay)));
  }
}

async function enqueueMonthlyDates(dates, requestedBy) {
  const values = Array.isArray(dates) ? dates : [dates];
  const months = new Set();
  for (const value of values) {
    const month = value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 7) : String(value || '').slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Invalid approved report export month');
    months.add(month);
  }
  const jobs = [];
  for (const yearMonth of months) jobs.push(await enqueue('monthly', { yearMonth }, { requestedBy }));
  return jobs;
}

async function initialize() {
  // Excel export recovery is an optional background subsystem. A missing or
  // partially migrated Excel-job table must never make the whole API report
  // DATABASE_STARTUP_FAILED when the core DB/schema is already healthy.
  try {
    const recovered = await store.recoverStaleRunning(10);
    if (recovered > 0) {
      console.warn(`[KTC] Re-queued ${recovered} stale Excel export job(s).`);
    }
    schedule(1000);
    return { ok: true, recovered };
  } catch (error) {
    console.warn(`[KTC] Excel export queue bootstrap deferred: ${error?.message || error}`);
    // Do not throw: initializeRuntime can mark the core API READY and the
    // queue can recover lazily when an export is requested.
    return { ok: false, deferred: true };
  }
}

module.exports = { enqueue, enqueueMonthlyDates, pump, schedule, initialize };