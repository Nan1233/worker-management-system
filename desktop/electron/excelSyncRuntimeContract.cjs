'use strict';
module.exports = typeof process !== 'undefined' && process.versions?.node && typeof process.resourcesPath === 'string'
  ? require('./excelSyncDesktopContract.cjs')
  : require('../../shared/excelSyncContract.cjs');
