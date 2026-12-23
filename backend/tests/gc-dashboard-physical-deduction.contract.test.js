'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
test('dashboard GC physical deduction total rejects missing or inconsistent event duration', () => {
 const source = fs.readFileSync(path.join(__dirname, '../controllers/dashboardController.js'), 'utf8');
 assert.ok(source.includes('e.process_id=1 AND (e.physical_deduction_hours IS NULL OR e.physical_deduction_hours<0 OR e.machine_time_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours) THEN 1 END'));
 assert.ok(source.includes('e.machine_time_hours IS NULL OR e.machine_time_hours<0 OR e.physical_deduction_hours IS NULL'));
});

test('dashboard legacy machine duration does not silently sum partial hours', () => {
 const source = fs.readFileSync(path.join(__dirname, '../controllers/dashboardController.js'), 'utf8');
 assert.ok(source.includes('CASE WHEN COUNT(*)>COUNT(ml.machine_time_hours) THEN NULL ELSE SUM(ml.machine_time_hours) END machine_hours'));
 assert.ok(source.includes('CASE WHEN COUNT(*)>COUNT(ml.machine_time_hours) THEN NULL ELSE SUM(ml.machine_time_hours)*60 END planned_minutes'));
 assert.ok(source.includes('if (value == null || String(value).trim() === "") return null; const n=Number(value); return Number.isFinite(n) ? n : null;'));
});
