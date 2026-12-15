'use strict';
const fs=require('node:fs'),path=require('node:path');
const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const owns=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
// npm's lockfile records exact resolved packages and the dev-only flag.
// A package is attributed only its own files, not a nested package tree.
function ownSize(dir){
 let bytes=0,files=0;
 for(const item of fs.readdirSync(dir,{withFileTypes:true})){
  if(item.name==='node_modules')continue;
  const file=path.join(dir,item.name);
  if(item.isDirectory()){const nested=ownSize(file);bytes+=nested.bytes;files+=nested.files;}
  else if(item.isFile()){bytes+=fs.statSync(file).size;files++;}
  else if(item.isSymbolicLink()){bytes+=Buffer.byteLength(fs.readlinkSync(file));files++;}
 }
 return {bytes,files};
}
function inspectArea(root,area){
 const dir=path.join(root,area);
 const lock=readJson(path.join(dir,'package-lock.json')).packages;
 const installed=readJson(path.join(dir,'node_modules/.package-lock.json')).packages;
 const packages=[];
 for(const [key,metadata] of Object.entries(installed)){
  if(!key.startsWith('node_modules/'))continue;
  const expected=lock[key];
  if(!expected)throw Error('Untracked installed dependency: '+area+'/'+key);
  const pkg=path.join(dir,key);
  const {bytes,files}=ownSize(pkg);
  packages.push({path:key,version:metadata.version,devOnly:expected.dev===true,bytes,files});
 }
 packages.sort((a,b)=>b.bytes-a.bytes||a.path.localeCompare(b.path));
 return {area,packages,packageCount:packages.length,packageBytes:packages.reduce((n,p)=>n+p.bytes,0),devOnlyBytes:packages.filter(p=>p.devOnly).reduce((n,p)=>n+p.bytes,0),devOnlyCount:packages.filter(p=>p.devOnly).length};
}
// Exact cache policy: npm ci --omit=dev installs a lockfile-defined production
// tree; never hand-delete packages or fall back to an unrelated lockfile.
// Validate npm's installed manifest against the canonical lock, and verify
// all non-optional production packages and direct runtime dependencies exist.
function checkDesktop(dir){
 const lock=readJson(path.join(dir,'package-lock.json')).packages;
 const installed=readJson(path.join(dir,'node_modules/.package-lock.json')).packages;
 for(const [key,actual] of Object.entries(installed)){
  if(!key.startsWith('node_modules/'))continue;
  const expected=lock[key];
  if(!expected||expected.dev===true||actual.version!==expected.version||
    (expected.integrity&&actual.integrity!==expected.integrity)||
    (expected.resolved&&actual.resolved!==expected.resolved))throw Error('Unexpected desktop dependency: '+key);
  if(!fs.existsSync(path.join(dir,key,'package.json')))throw Error('Missing desktop package: '+key);
 }
 for(const [key,expected] of Object.entries(lock)){
  if(!key.startsWith('node_modules/')||expected.dev===true||expected.optional===true||expected.devOptional===true)continue;
  if(!owns(installed,key))throw Error('Missing desktop production dependency: '+key);
 }
 for(const name of Object.keys(lock[''].dependencies||{})){
  if(!owns(installed,'node_modules/'+name))throw Error('Missing desktop direct dependency: '+name);
 }
 // Reject an accidentally restored full tree even if its metadata was replaced.
 for(const [key,expected] of Object.entries(lock)){
  if(key.startsWith('node_modules/')&&expected.dev===true&&fs.existsSync(path.join(dir,key)))throw Error('Dev-only package present: '+key);
 }
}
if(require.main===module){
 try{
  if(process.argv[2]==='--check-desktop'){checkDesktop(process.cwd());console.log('FAST_DESKTOP_PRODUCTION_DEPENDENCIES_PASS');}
  else{
   const stage=process.argv[2],output=process.argv[3];
   if(!['baseline','candidate'].includes(stage)||!output)throw Error('Expected baseline/candidate and output path');
   const areas=['backend','frontend','desktop'].map(area=>inspectArea(process.cwd(),area));
   fs.writeFileSync(output,JSON.stringify({stage,areas},null,2)+'\n');
   console.log('FAST_DEPENDENCY_PACKAGE_AUDIT '+JSON.stringify({stage,areas:areas.map(({packages,...summary})=>({...summary,top:packages.slice(0,20)}))}));
  }
 }catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={ownSize,inspectArea,checkDesktop};
