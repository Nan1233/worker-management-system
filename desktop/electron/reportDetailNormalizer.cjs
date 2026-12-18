'use strict';

const shared = (typeof process !== 'undefined' && process.versions?.node && typeof process.resourcesPath === 'string' ? require('./sharedDesktopResource.cjs').loadSharedResource('reportDetailNormalizer.cjs') : require('../../shared/reportDetailNormalizer.cjs'));

function normalizeDeductions(rows = [], report = null, machineLines = [], deductionTypes = []) {
  return shared.normalizeDeductions(rows, report, machineLines, deductionTypes, false);
}

module.exports = { ...shared, normalizeDeductions };
