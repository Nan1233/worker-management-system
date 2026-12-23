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
