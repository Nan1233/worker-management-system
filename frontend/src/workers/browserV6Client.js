export function buildBrowserV6Workbook(payload, templates, signal) {
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(new Error('Excel export cancelled'));return;}
  const worker=new Worker(new URL('./browserV6.worker.js',import.meta.url),{type:'module'});
  let done=false;
  const finish=(fn,value)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);worker.terminate();fn(value);};
  const abort=()=>finish(reject,new Error('Excel export cancelled'));
  const timer=setTimeout(()=>finish(reject,new Error('Excel worker timed out')),240000);
  signal?.addEventListener('abort',abort,{once:true});
  // Close the race between the initial aborted check and listener registration.
  if(signal?.aborted){abort();return;}
  worker.onmessage=({data})=>{if(data.id!==1)return;data.ok?finish(resolve,data):finish(reject,new Error(data.error));};
  worker.onerror=()=>finish(reject,new Error('Excel worker failed'));
  worker.onmessageerror=()=>finish(reject,new Error('Excel worker message failed'));
  if(done)return;
  try{worker.postMessage({id:1,payload,templates},Object.values(templates));}catch(error){finish(reject,error);}
 });
}
