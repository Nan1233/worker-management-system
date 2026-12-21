'use strict';

// Nine codes from canonical SQL; CVK from patchCvkProcessId.cjs.
// Resolve active process IDs from the TEST database at seed time.
const PROCESS_CODES = Object.freeze(['GC', 'MAI', 'DO', 'K1', 'K2', 'XLBV', 'EP', 'CAN', 'SX3', 'CVK']);
const accounts = [
  ...PROCESS_CODES.map(code => ({
    username: 'test_lead_' + code.toLowerCase(),
    full_name: 'Tổ trưởng TEST ' + code,
    role: 'lead',
    status: 'active',
    process_codes: [code]
  })),
  ...[PROCESS_CODES.slice(0, 4), PROCESS_CODES.slice(4, 7), PROCESS_CODES.slice(7)].map((codes, i) => ({
    username: 'test_manager_' + String(i + 1).padStart(2, '0'),
    full_name: 'Quản lý TEST ' + String(i + 1).padStart(2, '0'),
    role: 'manager',
    status: 'active',
    process_codes: codes
  }))
];
const MANAGEMENT_ACCOUNTS = Object.freeze(accounts.map(account => Object.freeze({
  ...account, process_codes: Object.freeze(account.process_codes)
})));

module.exports = { PROCESS_CODES, MANAGEMENT_ACCOUNTS };
