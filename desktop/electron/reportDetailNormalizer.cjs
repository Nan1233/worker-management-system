'use strict';

const shared = require(typeof process.resourcesPath === 'string' && require('node:fs').existsSync(require('node:path').join(process.resourcesPath, 'shared', 'reportDetailNormalizer.cjs')) ? require('node:path').join(process.resourcesPath, 'shared', 'reportDetailNormalizer.cjs') : '../../shared/reportDetailNormalizer.cjs');

function normalizeDeductions(rows = [], report = null, machineLines = [], deductionTypes = []) {
  return shared.normalizeDeductions(rows, report, machineLines, deductionTypes, false);
}

module.exports = { ...shared, normalizeDeductions };
