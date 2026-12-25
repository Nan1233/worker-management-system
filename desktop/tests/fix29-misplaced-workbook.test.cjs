'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { cleanupMisplacedCompanyFiles } = require('../electron/excelPaths.cjs');

for (const [name, target, removed] of [
  ['identical', 'abc', true],
  ['same size different bytes', 'xyz', false],
  ['different size', 'longer', false],
  ['missing destination', null, false]
]) {
  test('FIX29 preserves workbook unless identical: ' + name, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-fix29-'));
    try {
      const source = path.join(root, '2026', 'Gia công', 'A+B.xlsx');
      const destination = path.join(root, '2026', '12', 'A+B.xlsx');
      await fs.mkdir(path.dirname(source), {recursive:true});
      await fs.mkdir(path.dirname(destination), {recursive:true});
      await fs.writeFile(source, 'abc');
      if (target !== null) await fs.writeFile(destination, target);
      await cleanupMisplacedCompanyFiles(root, '2026-12-24');
      if (removed) await assert.rejects(fs.stat(source), {code:'ENOENT'});
      else assert.equal(await fs.readFile(source, 'utf8'), 'abc');
      if (target !== null) assert.equal(await fs.readFile(destination, 'utf8'), target);
    } finally { await fs.rm(root, {recursive:true,force:true}); }
  });
}
