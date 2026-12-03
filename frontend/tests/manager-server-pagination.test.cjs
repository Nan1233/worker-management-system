const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('SOURCE_CONTRACT: manager list service sends bounded server pagination and filters', () => {
  const source = read('src/services/productionService.ts');
  assert.match(source, /page:\s*filters\.page \|\| 1/);
  assert.match(source, /page_size:\s*filters\.pageSize \|\| 20/);
  assert.match(source, /process_name:\s*approved\?filters\.processName\|\|undefined:filters\.processName/);
  assert.match(source, /search:\s*approved\?filters\.search\?\.trim\(\)\|\|undefined:filters\.search\?\.trim\(\)/);
  assert.match(source, /shift:\s*approved\?filters\.shift\|\|undefined:filters\.shift/);
});

test('SOURCE_CONTRACT: pending page consumes server pagination and total count instead of client slice', () => {
  const source = read('src/pages/manager/Reports.tsx');
  assert.match(source, /setTotal\(result\.pagination\?\.total \|\| 0\)/);
  assert.match(source, /setPages\((?:Math\.max\(1, result\.pagination\?\.total_pages \|\| 1\)|lastPage)\)/);
  assert.match(source, /page, pageSize: 8/);
  assert.doesNotMatch(source, /filteredReports\.slice/);
});

test('SOURCE_CONTRACT: approved page consumes server pagination and total count instead of client slice', () => {
  const source = read('src/pages/manager/ApprovedReports.tsx');
  assert.match(source, /setTotal\(result\.pagination\?\.total \|\| 0\)/);
  assert.match(source, /setPages\((?:Math\.max\(1, result\.pagination\?\.total_pages \|\| 1\)|lastPage)\)/);
  assert.match(source, /page, pageSize: 20/);
  assert.doesNotMatch(source, /filteredReports\.slice/);
});

test('SOURCE_CONTRACT: filter/search changes reset page and clear stale selection', () => {
  for (const file of ['src/pages/manager/Reports.tsx', 'src/pages/manager/ApprovedReports.tsx']) {
    const source = read(file);
    assert.match(source, /setPage\(1\)/);
    if (file === "src/pages/manager/Reports.tsx") assert.match(source, /setSelectedIds\(\[\]\)/);
    assert.match(source, /\[date, range, process, shift, searchQuery\]/);
  }
});

test('SOURCE_CONTRACT: stale page response fencing remains active', () => {
  for (const file of ['src/pages/manager/Reports.tsx', 'src/pages/manager/ApprovedReports.tsx']) {
    const source = read(file);
    assert.match(source, /const requestSeq = \+\+reportLoadSeqRef\.current/);
    assert.match(source, /if \(!isCurrentRequest\(\)\) return/);
  }
});

test('SOURCE_CONTRACT: approve/reject invalidate both manager list caches before reload', () => {
  const source = read('src/services/productionService.ts');
  assert.match(source, /clearSessionCache\("manager-pending"\)/);
  assert.match(source, /clearSessionCache\("manager-approved"\)/);
  assert.match(source, /clearSessionCache\("manager-approved-v3"\)/);
  assert.match(source, /const postTempReview[\s\S]*?await api.post\(endpoint,payload\);\s*invalidateManagerReportCaches\(\)/);
  assert.match(source, /approveSelectedTempReports[^\n]*return postTempReview\("\/production-temp\/approve-selected"/);
  assert.match(source, /rejectSelectedTempReports[^\n]*return postTempReview\("\/production-temp\/reject-selected"/);
});

test('SOURCE_CONTRACT: Excel export remains separate from paginated manager list API', () => {
  const approvedActions = read('src/pages/manager/ApprovedReportsDesktopActions.tsx');
  const service = read('src/services/productionService.ts');
  assert.match(approvedActions, /syncAllExcel/);
  assert.match(service, /exportSelectedApprovedExcel/);
  assert.doesNotMatch(approvedActions, /getApprovedReports\([\s\S]{0,120}excelMonth/);
});

test('SOURCE_CONTRACT: search input is debounced before server request', () => {
  for (const file of ['src/pages/manager/Reports.tsx', 'src/pages/manager/ApprovedReports.tsx']) {
    const source = read(file);
    assert.match(source, /setTimeout\(\(\) => \{[\s\S]*setSearchQuery\(searchKeyword\.trim\(\)\)[\s\S]*\}, 250\)/);
    assert.match(source, /search:\s*searchQuery \|\| undefined/);
  }
});
