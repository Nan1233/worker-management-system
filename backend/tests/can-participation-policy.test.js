'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateCanParticipation}=require('../domain/factoryMachineRuleService');
const {normalizeCanParticipation}=require('../services/machineLineValidationService');
const line=(machine,start,end)=>({machine_code:machine,participation_start_at:'2026-12-13 '+start+':00',participation_end_at:'2026-12-13 '+end+':00'});
test('CAN intervals allow adjacent transfers but reject worker or machine overlap',()=>{
 const incoming=line('C2','09:00','10:00');
 const check=occupied=>validateCanParticipation({machineLines:[incoming],workerId:1,occupied}).valid;
 assert.equal(check([{...line('C1','08:00','09:00'),worker_id:1}]),true);
 assert.equal(check([{...line('C1','08:30','09:30'),worker_id:1}]),false);
 assert.equal(check([{...line('C2','09:30','10:30'),worker_id:2}]),false);
 assert.equal(check([{...line('C3','09:30','10:30'),worker_id:2}]),true);
 assert.equal(check([{machine_code:'C2',worker_id:2}]),false);
 assert.equal(check([{machine_code:'C1',worker_id:1}]),false);
 assert.equal(normalizeCanParticipation({}),null);
 assert.equal(normalizeCanParticipation({...incoming,participation_start_at:'2026-02-30 09:00:00'}),null);
 assert.equal(normalizeCanParticipation(incoming).participation_start_at,'2026-12-13 09:00:00.000');
});
