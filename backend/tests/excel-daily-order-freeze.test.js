'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workbookSourcePath = path.resolve(
  __dirname,
  '../../desktop/electron/monthlyWorkbookLocal.cjs'
);

const source = fs.readFileSync(workbookSourcePath, 'utf8');
// Load the Desktop module with Backend's installed dependencies available.
// The source lives under desktop/electron, while CI installs exceljs in backend/node_modules.
const Module = require('node:module');
const workbookModule = new Module(workbookSourcePath, module);
workbookModule.filename = workbookSourcePath;
workbookModule.paths = [
  ...Module._nodeModulePaths(path.dirname(workbookSourcePath)),
  ...Module._nodeModulePaths(path.resolve(__dirname, '..'))
];
workbookModule.load(workbookSourcePath);
const { _private: { sortReports } } = workbookModule.exports;

test('monthly workbook freezes only through worker name', () => {
  assert.match(
    source,
    /xSplit:\s*4/,
    'Workbook phải cố định đúng 4 cột dữ liệu: STT, Thời gian nhập, Mã NV và Tên NV'
  );

  assert.match(
    source,
    /topLeftCell:\s*'E6'/,
    'Cột bắt đầu cuộn phải là cột E'
  );

  assert.match(
    source,
    /activeCell:\s*'E6'/,
    'Ô hoạt động sau vùng freeze phải là E6'
  );
});

test('monthly workbook resets sequence for each report date', () => {
  assert.match(
    source,
    /if\s*\(currentDate !== previousDate\)\s*\{/,
    'Workbook phải nhận biết khi chuyển sang ngày báo cáo mới'
  );

  assert.match(
    source,
    /sequenceInDate\s*=\s*0/,
    'STT phải được đặt lại khi bắt đầu ngày mới'
  );

  assert.match(
    source,
    /sequenceInDate\s*\+=\s*1/,
    'STT phải tăng lần lượt trong cùng một ngày'
  );

  assert.match(
    source,
    /values\.stt\s*=\s*sequenceInDate/,
    'STT theo ngày phải được ghi vào dòng dữ liệu'
  );

  assert.match(
    source,
    /sheet\.mergeCells\(currentRowNumber,\s*1,\s*currentRowNumber,\s*4\)/,
    'Hàng phân cách ngày phải gộp A:D để ngày không hiện ###'
  );

  assert.match(
    source,
    /dateCell\.value\s*=\s*reportDate/,
    'Hàng phân cách ngày phải lấy ngày báo cáo từ work_date và ghi dạng text'
  );
});

test('monthly reports are ordered by report date, input time and worker code', () => {
  const reports = [
    { id: 4, work_date: '2026-12-02', created_at: '2026-12-02T08:00:00', worker_code: '599' },
    { id: 3, work_date: '2026-12-01', created_at: '2026-12-01T09:00:00', worker_code: '599' },
    { id: 2, work_date: '2026-12-01', created_at: '2026-12-01T08:00:00', worker_code: '600' },
    { id: 1, work_date: '2026-12-01', created_at: '2026-12-01T08:00:00', worker_code: '599' }
  ];
  const originalIds = reports.map((report) => report.id);

  assert.deepEqual(sortReports(reports).map((report) => report.id), [1, 2, 3, 4]);
  assert.deepEqual(reports.map((report) => report.id), originalIds, 'Sort không được mutate dữ liệu đầu vào');
});
