'use strict';
const path=require('node:path');
const RULE='react-hooks/static-components';
// ESLint --stats supplies per-file, per-pass measured rule timings.
// This is attribution to the rule listener, not proof of a specific component.
function summarize(results,cwd=process.cwd()){
 const files=[];
 for(const result of results){
  const passes=result.stats?.times?.passes;
  if(!Array.isArray(passes))continue;
  let ruleMs=0,observed=false;
  for(const pass of passes){
   const total=pass.rules?.[RULE]?.total;
   if(typeof total==='number'&&Number.isFinite(total)&&total>=0){ruleMs+=total;observed=true;}
  }
  if(observed)files.push({file:path.relative(cwd,result.filePath),ruleMs});
 }
 files.sort((a,b)=>b.ruleMs-a.ruleMs||a.file.localeCompare(b.file));
 return {rule:RULE,lintedFiles:results.length,observedFiles:files.length,totalRuleMs:files.reduce((n,f)=>n+f.ruleMs,0),files};
}
async function formatter(results){
 // Use the installed ESLint's own stylish formatter, retaining every warning
 // and error. CLI still controls exit status and uses the unmodified config.
 const {ESLint}=require(require.resolve('eslint',{paths:[process.cwd()]}));
 const stylish=await new ESLint().loadFormatter('stylish');
 const report=summarize(results);
 if(!report.observedFiles)throw Error('Missing static-components per-file ESLint statistics');
 if(process.env.FAST_LINT_PARITY_FILE){
  const fs=require('node:fs'),crypto=require('node:crypto');
  const stable=results.map(({stats,...r})=>({...r,filePath:path.relative(process.cwd(),r.filePath)})).sort((a,b)=>a.filePath.localeCompare(b.filePath));
  const digest=crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex');
  fs.writeFileSync(process.env.FAST_LINT_PARITY_FILE,JSON.stringify({files:stable.length,digest}));
 }
 return (await stylish.format(results))+'\nFAST_STATIC_COMPONENTS_PROFILE '+JSON.stringify(report)+'\n';
}
module.exports=formatter;
module.exports.summarize=summarize;
