'use strict';

// Node-only adapter. Not wired to any HTTP route until runtime and parity gates pass.
const { _buildCompanyData } = require('../controllers/companyExcelDataController');

const PROCESS_CODES = new Set(['CAN', 'EP', 'XLBV', 'GC', 'MAI', 'DO', 'K1', 'K2', 'SX3', 'CVK']);

async function buildWebV6Workbook({ yearMonth, actor, processCode, templateProvider, appPath }) {
  if (!actor) throw new Error('Authenticated export actor is required');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) throw new Error('Invalid export month');
  const code = String(processCode || '').trim().toUpperCase();
  if (!PROCESS_CODES.has(code)) throw new Error('Invalid export process');
  if (typeof templateProvider?.read !== 'function') throw new Error('Template provider is required');

  // Always obtain a fresh, actor-scoped approved snapshot on the server.
  // Never accept an HTTP-supplied payload or substitute an unrestricted actor.
  const payload = await _buildCompanyData(yearMonth, actor, [code]);
  if (payload.dataSource !== 'tidb.production_reports.approved'
      || payload.partialProcessData !== true
      || payload.selectedProcessCodes?.length !== 1
      || payload.selectedProcessCodes[0] !== code
      || !payload.processes?.[code]) {
    throw new Error('Invalid scoped approved export payload');
  }

  // Lazy Node dependency: deployment packaging must be validated before wiring.
  const { buildWorkerSplit } = require('../../desktop/electron/excelExportContractPatch.v6.cjs');
  const result = await buildWorkerSplit({
    appPath, date: yearMonth + '-01', payload, templateProvider
  });
  const workbook = result.processes?.[0];
  if (result.mode !== 'PROCESS_WORKBOOKS' || result.expectedFileCount !== 1
      || result.processes?.length !== 1 || result.summary !== null
      || workbook?.processCode !== code || !Buffer.isBuffer(workbook.buffer)
      || !workbook.buffer.length) {
    throw new Error('Invalid V6 workbook result');
  }
  return workbook;
}

module.exports = { buildWebV6Workbook };
