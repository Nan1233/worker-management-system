'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backend = path.resolve(__dirname, '..');
const service = fs.readFileSync(path.join(backend, 'services/machineProductionEventService.js'), 'utf8');
const controller = fs.readFileSync(path.join(backend, 'controllers/machineProductionEventController.js'), 'utf8');
const schema = fs.readFileSync(path.join(backend, 'database/KTC_DATABASE_BASELINE_FINAL.sql'), 'utf8');

function between(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing source marker: ${start}`);
  const to = source.indexOf(end, from);
  assert.notEqual(to, -1, `missing source marker: ${end}`);
  return source.slice(from, to);
}

test('BE-02 database key is event + canonical defect code + responsible worker', () => {
  assert.match(schema, /UNIQUE KEY uq_mped_event_code_worker \(machine_event_id, defect_code, responsible_worker_id\)/);
  const uniqueKey = (eventId, defectCode, workerId) => [eventId, defectCode, workerId].join('|');
  assert.equal(uniqueKey(701, 'NG-A', 11), uniqueKey(701, 'NG-A', 11));
  assert.notEqual(uniqueKey(701, 'NG-A', 11), uniqueKey(701, 'NG-A', 12));
  assert.notEqual(uniqueKey(701, 'NG-A', 11), uniqueKey(701, 'NG-B', 11));
});

test('BE-02 defect normalization validates each row but does not silently aggregate or discard duplicate rows', () => {
  const normalize = between(service, 'async function authoritativeDefects(', 'async function participantRows(');
  assert.match(normalize, /for \(const raw of items\)/);
  assert.match(normalize, /result\.push\(/);
  assert.doesNotMatch(normalize, /Map\(|groupBy|reduce\(/);
  assert.match(normalize, /responsible_worker_id/);
});

test('BE-02 create keeps event and defect inserts inside one transaction with rollback on failure', () => {
  const create = between(service, 'async function createEvent(', 'function assertExpectedEventVersion(');
  assert.match(create, /await connection\.beginTransaction\(\)/);
  assert.match(create, /INSERT INTO machine_production_events/);
  assert.match(create, /for \(const defect of defects\)[\s\S]*INSERT INTO machine_production_event_defects/);
  assert.match(create, /await connection\.commit\(\)/);
  assert.match(create, /catch\s*\(error\)\s*\{\s*await rollbackEventTransaction\(connection, error\);\s*throw error;\s*\}/);
});

test('BE-02 update locks the event and checks its version before replacing defects', () => {
  const update = between(service, 'async function updateEvent(', 'async function linkParticipants(');
  assert.match(update, /loadEvent\(connection, id, \{lock:true\}\)/);
  assert.match(update, /assertExpectedEventVersion\(before, patch\?\.expected_updated_at\)/);
  assert.ok(update.indexOf('assertExpectedEventVersion(') < update.indexOf('DELETE FROM machine_production_event_defects'));
  assert.match(update, /DELETE FROM machine_production_event_defects/);
  assert.match(update, /for\(const d of defects\)[\s\S]*INSERT INTO machine_production_event_defects/);
  assert.match(update, /await connection\.commit\(\)/);
  assert.match(update, /catch\s*\(error\)\s*\{\s*await rollbackEventTransaction\(connection, error\);\s*throw error;\s*\}/);
});

test('BE-02 concurrent updates serialize on the event row and stale retries fail before writes', () => {
  assert.match(service, /loadEvent\(connection, id, \{lock:true\}\)/);
  assert.match(service, /eventError\(409, 'MACHINE_EVENT_VERSION_REQUIRED'/);
  assert.match(service, /eventError\(409, 'MACHINE_EVENT_VERSION_CONFLICT'/);
  const update = between(service, 'async function updateEvent(', 'async function linkParticipants(');
  assert.ok(update.indexOf('assertExpectedEventVersion(') < update.indexOf('UPDATE machine_production_events'));
});

test('BE-02 physical event creation has a locking duplicate guard before insert', () => {
  const guard = between(service, 'async function assertUniquePhysicalEvent(', 'async function createEvent(');
  assert.match(guard, /SELECT id FROM machines WHERE id=\? FOR UPDATE/);
  assert.match(guard, /status IN \('pending','approved'\)/);
  assert.match(guard, /LIMIT 2 FOR UPDATE/);
  const create = between(service, 'async function createEvent(', 'function assertExpectedEventVersion(');
  assert.ok(create.indexOf('assertUniquePhysicalEvent(') < create.indexOf('INSERT INTO machine_production_events'));
});

test('BE-02 event approval does not re-insert defect rows', () => {
  const approval = between(service, 'async function approveEvent(', 'async function getEvent(');
  assert.match(approval, /status='approved'/);
  assert.doesNotMatch(approval, /INSERT INTO machine_production_event_defects/);
});

test('BE-02 duplicate-key database errors currently reach the generic controller fallback', () => {
  assert.match(controller, /function fail\(res,error,fallback\)\{ return res\.status\(error\.status\|\|500\)/);
  assert.doesNotMatch(controller, /ER_DUP_ENTRY|uq_mped_event_code_worker/);
});

// These are source/schema contract checks. They do not claim to execute TiDB's
// unique-index enforcement or real concurrent transactions. The disposable
// real-DB integration suite is separately gated by KTC_IT_DB_* variables.
