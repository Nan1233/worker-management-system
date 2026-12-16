'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../services/machineProductionEventService.js'),'utf8');
test('event creation persists physical deduction on same connection before audit and commit',()=>{
 const start=source.indexOf('async function createEvent(');
 const insert=source.indexOf('INSERT INTO machine_production_events',start);
 const deduction=source.indexOf('await updatePhysicalDeduction(connection,Number(insert.insertId)',insert);
 const audit=source.indexOf("action:'MACHINE_EVENT_CREATED'",deduction);
 const commit=source.indexOf('await connection.commit()',audit);
 assert.ok(start>=0&&start<insert&&insert<deduction&&deduction<audit&&audit<commit);
 assert.match(source.slice(commit),/rollbackEventTransaction\(connection, error\)/);
});
test('event update checks version and validates retained deduction before changing gross hours',()=>{
 const start=source.indexOf('async function updateEvent(');
 const version=source.indexOf('assertExpectedEventVersion(before',start);
 const validation=source.indexOf('gcNetHours(calc.machineTimeHours,physicalDeduction)',version);
 const write=source.indexOf('UPDATE machine_production_events SET',validation);
 const deduction=source.indexOf('await updatePhysicalDeduction(connection,Number(before.id)',write);
 assert.ok(start>=0&&start<version&&version<validation&&validation<write&&write<deduction);
 assert.match(source.slice(start,write),/before.physical_deduction_hours\?\?null/);
});
test('linked event retry does not overwrite physical deduction',()=>{
 const start=source.indexOf('const [eventId] = linkedIds');
 const end=source.indexOf('return getEvent(eventId, actor)',start);
 assert.ok(start>=0&&end>start);
 assert.match(source.slice(start,end),/MACHINE_EVENT_VERSION_CONFLICT/);
 assert.doesNotMatch(source.slice(start,end),/updatePhysicalDeduction/);
});
