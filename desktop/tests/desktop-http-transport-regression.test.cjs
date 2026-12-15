'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createDesktopHttpTransport} = require('../electron/desktopHttpTransport.cjs');
test('bodyless HTTP responses remain valid after transport reconstruction', async () => {
 const original = global.fetch;
 try {
  const {fetchWithTimeout} = createDesktopHttpTransport({apiBaseUrl:'https://example.invalid',requestTimeoutMs:1000});
  for (const status of [204,205,304]) {
   global.fetch = async () => ({status,statusText:'',headers:new Headers(),body:{},arrayBuffer:async()=>new ArrayBuffer(0)});
   const response = await fetchWithTimeout('https://example.invalid');
   assert.equal(response.status,status);
   assert.equal(await response.text(),'');
  }
 } finally { global.fetch=original; }
});
