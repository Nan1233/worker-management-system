'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createDashboardSummaryCache} = require('../services/dashboardSummaryCache');
test('FIX21 cache key includes live process assignments before lookup', () => {
  const source = fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
  const assignment = source.indexOf('SELECT DISTINCT process_id FROM manager_processes WHERE manager_id = ? ORDER BY process_id');
  const lookup = source.indexOf('dashboardCache.get(cacheKey)');
  assert.ok(assignment >= 0 && assignment < lookup);
  assert.match(source, /cacheKey=.*\$\{assignmentKey\}/);
});
test('FIX21 invalidation prevents stale publication', () => {
  const cache = createDashboardSummaryCache();
  const generation = cache.generation();
  assert.equal(cache.publish('scope-A', {value:1}, generation), true);
  assert.equal(cache.get('scope-B'), undefined);
  cache.invalidate();
  assert.equal(cache.publish('scope-A', {value:2}, generation), false);
  assert.equal(cache.get('scope-A'), undefined);
});

test('FIX21 rechecks assignment before publishing computed summary', () => {
  const source = fs.readFileSync(path.join(__dirname,'../controllers/dashboardController.js'),'utf8');
  const recheck = source.indexOf('await readAssignmentKey() !== assignmentKey');
  assert.ok(recheck > 0 && recheck < source.indexOf('dashboardCache.publish(cacheKey'));
});
