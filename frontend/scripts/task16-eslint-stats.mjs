import { ESLint } from 'eslint';
import { writeFile } from 'node:fs/promises';
import { relative } from 'node:path';
import { performance } from 'node:perf_hooks';

const eslint = new ESLint({ stats: true, concurrency: 'off', cache: false });
const start = performance.now();
const results = await eslint.lintFiles(['.']);
const elapsedMs = performance.now() - start;
const rule = 'react-hooks/static-components';
const rows = results.map(r => {
  const passes = r.stats?.times?.passes;
  if (!Array.isArray(passes) || !passes.length) throw Error('Missing stats: ' + r.filePath);
  const rules = {};
  let parseMs = 0, totalMs = 0;
  for (const p of passes) {
    parseMs += p.parse?.total ?? 0;
    totalMs += p.total;
    for (const [name, timing] of Object.entries(p.rules ?? {})) {
      if (!Number.isFinite(timing.total)) throw Error('Invalid rule timing: ' + name);
      rules[name] = (rules[name] ?? 0) + timing.total;
    }
  }
  return { file: relative(process.cwd(), r.filePath), parseMs, totalMs, rules, staticMs: rules[rule] ?? 0 };
});
const staticTotalMs = rows.reduce((s,r) => s+r.staticMs,0);
if (!(staticTotalMs > 0)) throw Error('No static-components timing collected');
const top10 = rows.sort((a,b)=>b.staticMs-a.staticMs).slice(0,10).map(({file,parseMs,totalMs,staticMs})=>({file,parseMs,totalMs,staticMs,sharePercent:100*staticMs/staticTotalMs}));
const summary = { elapsedMs, files: rows.length, staticTotalMs, top10, errors: results.reduce((s,r)=>s+r.errorCount,0) };
await writeFile('eslint-stats.json', JSON.stringify({summary,rows},null,2));
console.log('ESLINT_STATS_SUMMARY '+JSON.stringify(summary));
console.log((await eslint.loadFormatter('stylish')).format(results));
if (summary.errors) process.exitCode=1;
