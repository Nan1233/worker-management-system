const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');

const sharedSource = path.resolve(__dirname, '../../shared/excelSyncContract.cjs');
if (!fs.existsSync(sharedSource)) {
  throw new Error(`[KTC] Thiếu shared Excel sync contract: ${sharedSource}`);
}
const outputCalculationSource = path.resolve(__dirname, '../../shared/productionOutput.cjs');
if (!fs.existsSync(outputCalculationSource)) {
  throw new Error('[KTC] Thiếu shared production output calculation contract.');
}

const entries = Array.isArray(pkg?.build?.extraResources) ? pkg.build.extraResources : [];
const hasSharedContract = entries.some((entry) => {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.from !== '../shared' || entry.to !== 'shared') return false;
  const filter = Array.isArray(entry.filter) ? entry.filter : [];
  return filter.includes('excelSyncContract.cjs') || filter.includes('**/*');
});

if (!hasSharedContract) {
  throw new Error('[KTC] electron-builder phải đóng gói ../shared/excelSyncContract.cjs vào resources/shared.');
}

const reportDetailsSource = path.resolve(__dirname, '../../shared/reportDetailNormalizer.cjs');
if (!fs.existsSync(reportDetailsSource) || !entries.some(entry => entry?.from === '../shared' && entry?.to === 'shared' && (entry.filter?.includes('reportDetailNormalizer.cjs') || entry.filter?.includes('**/*')))) {
  throw new Error('[KTC] Missing packaged shared report detail normalizer.');
}

const excelDateSource = path.resolve(__dirname, '../../shared/excelDateKey.cjs');
if (!fs.existsSync(excelDateSource) || !entries.some(entry => entry?.from === '../shared' && entry?.to === 'shared' && (entry.filter?.includes('excelDateKey.cjs') || entry.filter?.includes('**/*')))) {
  throw new Error('[KTC] Missing packaged shared Excel date key.');
}

const monthlySource = fs.readFileSync(path.resolve(__dirname,'../electron/monthlyWorkbookLocal.cjs'),'utf8');
if (!monthlySource.includes("require('./excelSyncRuntimeContract.cjs')")) throw new Error('Monthly workbook missing shared runtime contract');
const runtimeConsumers = [
  path.resolve(__dirname, '../electron/excelSyncRuntimeContract.cjs'),
  path.resolve(__dirname, '../electron/excelSyncDesktopContract.cjs'),
  path.resolve(__dirname, '../electron/excelDbSync.cjs')
];
for (const file of runtimeConsumers) {
  const source = fs.readFileSync(file, 'utf8');
  if (!/require\s*\(\s*(?:['"]\.\.\/\.\.\/shared\/excelSyncContract\.cjs['"]|[\s\S]*?['"]\.\.\/\.\.\/shared\/excelSyncContract\.cjs['"])\s*\)/.test(source)) {
    throw new Error(`[KTC] Runtime consumer không còn dùng shared contract chuẩn: ${file}`);
  }
}



console.log('[KTC] Packaged shared Excel contract check OK');
