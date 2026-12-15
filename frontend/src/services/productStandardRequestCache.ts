type Entry<T>={promise:Promise<T>;expiresAt:number};
const cache=new Map<string,Entry<unknown>>();
const MAX_ENTRIES=500;
const keyOf=(processId:number,machine:string,product:string,workDate?:string)=>[processId,machine.trim().toUpperCase(),product.trim(),workDate||""].join("|");
export function getCachedResolvedProductStandard<T>(processId:number,machine:string,product:string,loader:()=>Promise<T>,workDate?:string):Promise<T>{
 const key=keyOf(processId,machine,product,workDate), now=Date.now(), hit=cache.get(key) as Entry<T>|undefined;
 if(hit && hit.expiresAt>now) return hit.promise;
 const promise=loader().catch(e=>{if(cache.get(key)?.promise===promise)cache.delete(key);throw e;});
 for(const [expiredKey,entry] of cache) if(entry.expiresAt<=now) cache.delete(expiredKey);
 if(cache.size>=MAX_ENTRIES){const oldest=cache.keys().next().value;if(oldest!==undefined)cache.delete(oldest);}
 cache.set(key,{promise,expiresAt:now+5*60_000}); return promise;
}
export function clearProductStandardRequestCache():void { cache.clear(); }
