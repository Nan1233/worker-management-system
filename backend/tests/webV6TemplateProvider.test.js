'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createWebV6TemplateProvider } = require('../services/webV6TemplateProvider');

const names = [
  'Workbook1.xlsx',
  '03_MAU_KIEM_1.xlsx',
  '04_MAU_KIEM_2.xlsx',
  'Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx'
];

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ktc-v6-provider-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'private');
  await fs.mkdir(root);
  return { base, root, provider: createWebV6TemplateProvider(root) };
}

test('reads exact bytes for all four allowlisted templates', async t => {
  const { root, provider } = await fixture(t);
  for (const name of names) {
    const bytes = Buffer.from('fixture:' + name);
    await fs.writeFile(path.join(root, name), bytes);
    assert.deepEqual(await provider.read(name), bytes);
  }
});

test('rejects existing unlisted files, traversal and absolute paths', async t => {
  const { root, base, provider } = await fixture(t);
  await fs.writeFile(path.join(root, 'other.xlsx'), 'private');
  await fs.writeFile(path.join(base, names[0]), 'outside');
  await fs.writeFile(path.join(root, names[0]), 'inside');
  for (const name of ['other.xlsx', '../' + names[0], './' + names[0],
    '..\\' + names[0], path.join(root, names[0]), path.join(base, names[0])]) {
    await assert.rejects(provider.read(name), /not allowlisted/);
  }
  assert.throws(() => createWebV6TemplateProvider('relative'), /absolute/);
});

test('rejects symlink escape and internal file aliases', async t => {
  const { root, base, provider } = await fixture(t);
  const outside = path.join(base, 'outside.xlsx');
  await fs.writeFile(outside, 'outside');
  await fs.symlink(outside, path.join(root, names[0]), 'file');
  await assert.rejects(provider.read(names[0]), /escapes/);
  await fs.writeFile(path.join(root, names[2]), 'inside');
  await fs.symlink(path.join(root, names[2]), path.join(root, names[1]), 'file');
  await assert.rejects(provider.read(names[1]), /escapes/);
});

test('rejects empty files, missing files and directories without fallback', async t => {
  const { root, base, provider } = await fixture(t);
  await fs.writeFile(path.join(root, names[0]), '');
  await fs.mkdir(path.join(root, names[1]));
  await fs.writeFile(path.join(base, names[2]), 'alternate template');
  await fs.writeFile(path.join(root, names[3]), 'valid alternate');
  await assert.rejects(provider.read(names[0]), /Invalid Excel template file/);
  await assert.rejects(provider.read(names[1]), /Invalid Excel template file/);
  await assert.rejects(provider.read(names[2]), { code: 'ENOENT' });
  await assert.rejects(createWebV6TemplateProvider(path.join(base, 'missing')).read(names[3]), { code: 'ENOENT' });
  assert.deepEqual(await provider.read(names[3]), Buffer.from('valid alternate'));
});
