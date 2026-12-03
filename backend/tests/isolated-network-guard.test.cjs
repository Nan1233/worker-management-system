'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
require('../scripts/unit-test-network-guard.cjs');

test('isolated guard blocks external TCP before connection', () => {
  const socket = new net.Socket();
  try {
    assert.throws(() => socket.connect({host:'192.0.2.1',port:3306}), {code:'KTC_TEST_NETWORK_BLOCKED'});
  } finally { socket.destroy(); }
});
test('isolated guard blocks named pipe connection', () => {
  const socket = new net.Socket();
  try {
    assert.throws(() => socket.connect({path:'ktc-test-no-pipe'}), {code:'KTC_TEST_NETWORK_BLOCKED'});
  } finally { socket.destroy(); }
});
