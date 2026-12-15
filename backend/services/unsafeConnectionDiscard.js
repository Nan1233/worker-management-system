'use strict';
// Unsafe sessions are never released to a reusable pool. One discard attempt
// per connection, including concurrent cleanup callers.
const attempts=new WeakMap();
async function discardConnection(connection){
 if(!attempts.has(connection)){
  attempts.set(connection,Promise.resolve().then(async()=>{
   try {
    if(typeof connection.destroy==='function')await connection.destroy();
    else { console.error('UNSAFE_CONNECTION_NO_DESTROY'); return false; }
    return true;
   }catch(error){console.error('UNSAFE_CONNECTION_DISCARD_FAILED',error?.code||error?.name);return false;}
  }));
 }
 return attempts.get(connection);
}
module.exports={discardConnection};
