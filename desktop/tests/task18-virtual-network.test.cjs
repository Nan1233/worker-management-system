'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {createDesktopHttpTransport} = require('../electron/desktopHttpTransport.cjs');

test('real loopback HTTP: unavailable service, deadline through body, connection reset and explicit retry', {timeout: 15000}, async () => {
  let attempts = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/retry') {
      attempts++;
      res.writeHead(attempts === 1 ? 503 : 200, {'Content-Type':'application/json'});
      return res.end(JSON.stringify(attempts === 1 ? {message:'synthetic unavailable'} : {ok:true}));
    }
    if (req.url === '/slow') {
      res.writeHead(200, {'Content-Type':'text/plain'});
      res.write('partial');
      return;
    }
    if (req.url === '/reset') return req.socket.destroy();
    res.writeHead(404); res.end();
  });
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const transport = createDesktopHttpTransport({apiBaseUrl:base,requestTimeoutMs:800});
  try {
    const unavailable = await transport.fetchWithTimeout(base+'/retry');
    assert.equal(unavailable.status,503);
    assert.equal(await transport.readApiError(unavailable),'synthetic unavailable');
    assert.equal(attempts,1,'transport must not silently retry');
    await assert.rejects(transport.fetchWithTimeout(base+'/slow'),{code:'API_TIMEOUT'});
    await assert.rejects(transport.fetchWithTimeout(base+'/reset'),{code:'API_FETCH_FAILED'});
    const recovered = await transport.fetchWithTimeout(base+'/retry');
    assert.deepEqual(await recovered.json(),{ok:true});
    assert.equal(attempts,2);
    console.log('TASK18_REAL_LOOPBACK_PASS 503 body-deadline socket-reset explicit-retry');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
});
