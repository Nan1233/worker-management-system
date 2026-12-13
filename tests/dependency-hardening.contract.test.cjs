const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

test('dependency hardening pins vulnerable uuid transitively without force upgrades', () => {
  for (const file of ['backend/package.json', 'frontend/package.json']) {
    const pkg = readJson(file);
    assert.equal(pkg.overrides?.uuid, '11.1.1', `${file} must pin patched uuid`);
    const scripts = Object.values(pkg.scripts || {}).join('\n');
    assert.doesNotMatch(scripts, /npm audit fix --force/i, `${file} must not force dependency downgrades`);
  }
});

test('lockfiles carry the patched uuid version contract', () => {
  const candidates = ['backend/package-lock.json', 'frontend/package-lock.json'];
  const files = candidates.filter((file) => fs.existsSync(path.join(ROOT, file)));

  assert.ok(files.length > 0, 'At least one package lockfile must exist');

  for (const file of files) {
    const lock = readJson(file);
    assert.equal(
      lock.packages?.['node_modules/uuid']?.version,
      '11.1.1',
      `${file} must resolve uuid to patched version 11.1.1`
    );
  }
});

test('backend and desktop resolve only patched unzipper versions',()=>{
 for(const pkg of ['backend','desktop']){
  assert.equal(readJson(pkg+'/package.json').overrides.unzipper,'0.12.5');
  const entries=Object.entries(readJson(pkg+'/package-lock.json').packages).filter(([key])=>key.endsWith('/unzipper'));
  assert.ok(entries.length>0);
  for(const [key,value] of entries)assert.equal(value.version,'0.12.5',pkg+': '+key);
 }
});
