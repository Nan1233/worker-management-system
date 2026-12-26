'use strict';

const { createHash } = require('node:crypto');

function sha256Buffer(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('Expected a Buffer when calculating workbook SHA-256');
  }
  return createHash('sha256').update(buffer).digest('hex');
}

function verifyStagedWorkbook(staged, expectedLength, expectedHash) {
  if (!Buffer.isBuffer(staged) || staged.length !== expectedLength || typeof expectedHash !== 'string') {
    return false;
  }
  return sha256Buffer(staged) === expectedHash;
}

module.exports = { sha256Buffer, verifyStagedWorkbook };
