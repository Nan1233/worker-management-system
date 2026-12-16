'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const lock = require('../middleware/approvedReportEditLock');
function request(id) {
  return { req: { params: { id } }, res: new EventEmitter() };
}
test('same report serializes edits while another report proceeds independently', async () => {
  const a = request(101), b = request('101'), c = request(102);
  const entered = [];
  await lock(a.req,a.res,()=>entered.push('a'));
  const waiting = lock(b.req,b.res,()=>entered.push('b'));
  await lock(c.req,c.res,()=>entered.push('c'));
  assert.deepEqual(entered,['a','c']);
  c.res.emit('finish');
  a.res.emit('finish');
  await waiting;
  assert.deepEqual(entered,['a','c','b']);
  b.res.emit('finish');
});
test('aborted queued request never enters mutation and preserves successor order', async () => {
  const a = request(201), b = request(201), c = request(201);
  const entered = [];
  await lock(a.req,a.res,()=>entered.push('a'));
  const second = lock(b.req,b.res,()=>entered.push('b'));
  const third = lock(c.req,c.res,()=>entered.push('c'));
  b.req.aborted = true;
  b.res.emit('close');
  await Promise.resolve();
  assert.deepEqual(entered,['a']);
  a.res.emit('close');
  await Promise.all([second,third]);
  assert.deepEqual(entered,['a','c']);
  c.res.emit('finish');
  c.res.emit('close');
  const d = request(201);
  await lock(d.req,d.res,()=>entered.push('d'));
  assert.deepEqual(entered,['a','c','d']);
  d.res.emit('finish');
});
