'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {ownSize}=require('./fast-dependency-audit.cjs');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const roots=['@eslint/js','globals','eslint-plugin-react-hooks','eslint-plugin-react-refresh','typescript-eslint','eslint','typescript','@types/node','@types/react','@types/react-dom'];
function resolve(packages,key,name){
 let dir=key;
 for(;;){
  const candidate=(dir?dir+'/':'')+'node_modules/'+name;
  if(Object.hasOwn(packages,candidate))return candidate;
  if(!dir)return null;
  const i=dir.lastIndexOf('/node_modules/');dir=i<0?'':dir.slice(0,i);
 }
}
function closure(packages){
 const seen=new Set();
 function visit(key){
  if(seen.has(key))return;
  const p=packages[key];if(!p)throw Error('Missing lint dependency '+key);
  seen.add(key);
  for(const name of new Set([...Object.keys(p.dependencies||{}),...Object.keys(p.optionalDependencies||{}),...Object.keys(p.peerDependencies||{})])){
   const child=resolve(packages,key,name);
   if(child)visit(child);
   else if(!Object.hasOwn(p.optionalDependencies||{},name)&&!p.peerDependenciesMeta?.[name]?.optional)throw Error('Unresolved lint dependency '+key+' '+name);
  }
  const i=key.lastIndexOf('/node_modules/');
  if(i>=0)visit(key.slice(0,i));
 }
 for(const name of roots)visit('node_modules/'+name);
 return seen;
}
function load(dir){
 const canonical=read(path.join(dir,'package-lock.json')).packages;
 const installed=read(path.join(dir,'node_modules/.package-lock.json')).packages;
 const keep=closure(canonical);
 return {canonical,installed,keep};
}
function check(dir){
 const {canonical,installed,keep}=load(dir);
 const manifest=read(path.join(dir,'node_modules/.ktc-lint-closure.json'));
 const expected=[...keep].filter(k=>Object.hasOwn(installed,k)).sort();
 if(JSON.stringify(manifest)!==JSON.stringify(expected))throw Error('Lint closure manifest mismatch');
 for(const key of keep){
  const p=canonical[key],actual=installed[key];
  if(!actual){if(!p.optional&&!p.devOptional)throw Error('Missing installed lint dependency '+key);continue;}
  if(actual.version!==p.version||actual.integrity!==p.integrity||actual.resolved!==p.resolved)throw Error('Lint lock integrity mismatch '+key);
  if(read(path.join(dir,key,'package.json')).version!==p.version)throw Error('Lint package version mismatch '+key);
 }
 for(const key of Object.keys(installed))if(key.startsWith('node_modules/')&&!keep.has(key)&&fs.existsSync(path.join(dir,key)))throw Error('Unexpected lint package '+key);
 return expected;
}
function prune(dir){
 const {canonical,installed,keep}=load(dir);
 const retained=[],removed=[];
 for(const [key,actual] of Object.entries(installed)){
  if(!key.startsWith('node_modules/'))continue;
  const p=canonical[key];
  if(!p||actual.version!==p.version||actual.integrity!==p.integrity||actual.resolved!==p.resolved)throw Error('Full install integrity mismatch '+key);
  const entry={key,...ownSize(path.join(dir,key))};
  (keep.has(key)?retained:removed).push(entry);
 }
 for(const {key} of removed.sort((a,b)=>b.key.length-a.key.length)){
  if([...keep].some(k=>k.startsWith(key+'/')))throw Error('Cannot remove ancestor '+key);
  fs.rmSync(path.join(dir,key),{recursive:true,force:true});
 }
 // npm-generated executables are unnecessary for the explicit node ESLint CLI;
 // remove only dangling symlinks, not valid retained executable entries.
 const bin=path.join(dir,'node_modules/.bin');
 if(fs.existsSync(bin))for(const name of fs.readdirSync(bin)){
  const file=path.join(bin,name);if(fs.lstatSync(file).isSymbolicLink()&&!fs.existsSync(file))fs.unlinkSync(file);
 }
 fs.writeFileSync(path.join(dir,'node_modules/.ktc-lint-closure.json'),JSON.stringify(retained.map(x=>x.key).sort()));
 check(dir);
 const sum=rs=>rs.reduce((n,r)=>n+r.bytes,0);
 const audit={retained:retained.length,removed:removed.length,retainedBytes:sum(retained),removedBytes:sum(removed),packages:{retained,removed}};
 fs.writeFileSync(path.join(process.env.RUNNER_TEMP||require('node:os').tmpdir(),'fast-lint-closure-audit.json'),JSON.stringify(audit,null,2));
 console.log('FAST_LINT_CLOSURE_AUDIT '+JSON.stringify({...audit,packages:undefined,largestRemoved:removed.sort((a,b)=>b.bytes-a.bytes).slice(0,15)}));
}
if(require.main===module){try{const mode=process.argv[2];if(mode==='prune')prune(process.cwd());else if(mode==='check'){check(process.cwd());console.log('FAST_LINT_CLOSURE_INTEGRITY_PASS');}else throw Error('Expected prune/check');}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={closure,resolve,check,prune,roots};
