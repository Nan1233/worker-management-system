'use strict';
// Unit-test preload: defense in depth, not an OS sandbox.
const net = require('node:net');
const original = net.Socket.prototype.connect;
function local(host) {
  return ['localhost','127.0.0.1','::1','::ffff:127.0.0.1'].includes(String(host || 'localhost').toLowerCase());
}
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  let host;
  let pipe = false;
  if (first && typeof first === 'object') {
    host = first.host;
    pipe = Boolean(first.path);
  } else if (typeof first === 'number') {
    host = typeof args[1] === 'string' ? args[1] : undefined;
  } else {
    pipe = true;
  }
  if (pipe || !local(host)) {
    throw Object.assign(new Error('External socket blocked in isolated unit tests'), {code:'KTC_TEST_NETWORK_BLOCKED'});
  }
  return original.apply(this,args);
};
