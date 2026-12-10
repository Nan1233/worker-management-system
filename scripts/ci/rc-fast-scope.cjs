'use strict';
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
function classify(paths) {
 const result={backend:false,frontend:false,desktop:false};
 for(const file of paths){
  if(file.startsWith('docs/') || /^(README|CHANGELOG)\.md$/.test(file))continue;
  if(file.startsWith('frontend/'))result.frontend=true;
  else if(file.startsWith('desktop/'))result.desktop=true;
  else if(file.startsWith('backend/')){result.backend=true;result.frontend=true;result.desktop=true;}
  else {result.backend=true;result.frontend=true;result.desktop=true;}
 }
 return result;
}
if(require.main===module){
 let paths;
 try {
  if(process.env.EVENT!=='push'||!/^[a-f0-9]{40}$/.test(process.env.BEFORE||'')||/^0+$/.test(process.env.BEFORE))throw Error('unknown base');
  paths=execFileSync('git',['diff','--name-only','-z',process.env.BEFORE,'HEAD'],{encoding:'utf8'}).split('\0').filter(Boolean);
 }catch{paths=['unknown'];}
 const result=classify(paths);
 fs.appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(result).map(([k,v])=>k+'='+v+'\n').join(''));
 console.log(JSON.stringify({paths,result}));
}
module.exports={classify};
