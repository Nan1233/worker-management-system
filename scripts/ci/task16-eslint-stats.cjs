'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {ESLint}=require(path.resolve('node_modules/eslint'));
async function main(){
 const eslint=new ESLint({stats:true,cache:false,concurrency:'off'});
 const start=performance.now();
 const results=await eslint.lintFiles(['.']);
 const wallMs=performance.now()-start;
 const rows=results.map(r=>{
  assert.ok(r.stats?.times?.passes?.length,'Missing ESLint per-file stats');
  const passes=r.stats.times.passes;
  const ruleMs=passes.reduce((sum,p)=>sum+Number(p.rules?.['react-hooks/static-components']?.total||0),0);
  const parseMs=passes.reduce((sum,p)=>sum+Number(p.parse?.total||0),0);
  return {file:path.relative(process.cwd(),r.filePath),ruleMs,parseMs,totalMs:passes.reduce((sum,p)=>sum+Number(p.total||0),0),errors:r.errorCount,warnings:r.warningCount};
 }).sort((a,b)=>b.ruleMs-a.ruleMs);
 const totals=rows.reduce((a,r)=>({ruleMs:a.ruleMs+r.ruleMs,parseMs:a.parseMs+r.parseMs,errors:a.errors+r.errors,warnings:a.warnings+r.warnings}),{ruleMs:0,parseMs:0,errors:0,warnings:0});
 assert.ok(totals.ruleMs>0,'Missing static-components timings');
 const representative=rows.find(r=>r.ruleMs>0);
 const config=await eslint.calculateConfigForFile(representative.file);
 const severity=config.rules['react-hooks/static-components'];
 assert.ok(Number(severity[0])>0,'Rule must remain enabled');
 const evidence={node:process.version,fileCount:rows.length,wallMs,totals,staticComponentsSeverity:severity,parser:config.languageOptions.parser?.meta,files:rows};
 fs.writeFileSync(process.argv[2],JSON.stringify(evidence,null,2));
 console.log('ESLINT_STATS_SUMMARY '+JSON.stringify({...evidence,files:undefined}));
 console.log('ESLINT_STATIC_COMPONENTS_TOP '+JSON.stringify(rows.slice(0,30)));
 const formatter=await eslint.loadFormatter('stylish');
 console.log(formatter.format(results));
 if(totals.errors)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;});
