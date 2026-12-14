'use strict';
// Unref'd sampling never keeps a healthy test alive. Report resource types only.
const timer=setInterval(()=>{
 const counts={};
 for(const type of process.getActiveResourcesInfo())counts[type]=(counts[type]||0)+1;
 process.stderr.write('# KTC_RESOURCE_TYPES '+JSON.stringify(counts)+'\n');
},3000);
timer.unref();
