'use strict';
const fs=require('node:fs');
const path=require('node:path');
const dir=process.argv[2]||'validation-artifacts';
const profiles=fs.readdirSync(dir).filter(n=>n.endsWith('.cpuprofile')).sort((a,b)=>fs.statSync(path.join(dir,b)).mtimeMs-fs.statSync(path.join(dir,a)).mtimeMs);
const file=process.argv[3]||profiles[0];
if(!file)throw Error('No CPU profile found');
const p=JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'));
const nodes=new Map(p.nodes.map(n=>[n.id,n]));
const self=new Map(),inclusive=new Map(),parents=new Map();
for(const n of p.nodes)for(const child of n.children||[])parents.set(child,n.id);
for(let i=0;i<p.samples.length;i++){
 const id=p.samples[i],us=p.timeDeltas[i]||0;
 self.set(id,(self.get(id)||0)+us);
 let cur=id;while(cur!==undefined){inclusive.set(cur,(inclusive.get(cur)||0)+us);cur=parents.get(cur);}
}
const frame=n=>({fn:n.callFrame.functionName||'(anonymous)',url:n.callFrame.url,line:n.callFrame.lineNumber+1});
const top=m=>[...m].sort((a,b)=>b[1]-a[1]).slice(0,30).map(([id,us])=>({...frame(nodes.get(id)),ms:Math.round(us/1000)}));
const result={file,sampledMs:Math.round(p.timeDeltas.reduce((a,b)=>a+b,0)/1000),self:top(self),inclusive:top(inclusive)};
console.log(JSON.stringify(result,null,2));
fs.writeFileSync(path.join(dir,'excel-cpu-profile-summary.json'),JSON.stringify(result,null,2));
