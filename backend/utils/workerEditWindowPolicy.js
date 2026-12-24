'use strict';

// Temporary KTC business policy. Set true only when the customer approves
// restoring the 10-minute worker self-edit window. The canonical lifecycle allows
// worker edits while pending and after rejection so the same report can be resubmitted.
const WORKER_EDIT_TIME_LIMIT_ENABLED = false;
const WORKER_EDIT_WINDOW_MS = 10 * 60 * 1000;
const WORKER_EDITABLE_STATUSES = Object.freeze(['pending', 'rejected']);

const parseDbTimestampMs = (value) => {
    if (!value) return NaN;
    const text = String(value).trim();
    if (!text) return NaN;
    const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
        ? text.replace(" ", "T") + "Z"
        : text;
    const parsed = new Date(normalized).getTime();
    return Number.isFinite(parsed) ? parsed : NaN;
};

// Pending reports: the worker's 10-minute window starts when the report is created.
// Rejected reports (lifecycle pending -> rejected -> edit -> pending): the window
// starts when the reviewer rejected it. Reject writes updated_at=NOW().
const getWorkerEditWindowStart = (report) => {
    const fromRejection = String(report?.status || "").toLowerCase() === "rejected";
    const value = fromRejection ? report.updated_at : report.created_at;
    return { startMs: parseDbTimestampMs(value), value, fromRejection };
};

module.exports = {
    WORKER_EDIT_TIME_LIMIT_ENABLED,
    WORKER_EDIT_WINDOW_MS,
    WORKER_EDITABLE_STATUSES,
    getWorkerEditWindowStart
};
