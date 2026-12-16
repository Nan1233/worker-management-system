const {test}=require('node:test');
const assert=require('node:assert/strict');
const jwt=require('jsonwebtoken');
const Module=require('node:module');
const secret='synthetic-test-secret-not-production';
const sid='12345678-1234-1234-1234-123456789abc';
function load(name,state){
  const file=require.resolve('../middleware/'+name);
  const m=new Module(file,module);
  m.filename=file; m.paths=module.paths;
  const original=m.require.bind(m);
  m.require=(id)=>{
    if(id==='../config/db') return {promise:()=>({query:async()=>{if(state.userError)throw state.userError;return [[{id:1,username:'fixture',role:'worker',status:state.disabled?'inactive':'active',worker_id:2,worker_status:'active'}]];}})};
    if(id==='../services/refreshSessionService')return {assertActiveAccessSession:async()=>{state.sessionCalls++;if(state.sessionError)throw state.sessionError;return !state.revoked;}};
    if(id==='../utils/authUserCache')return {getOrLoadAuthUser:(key,loader)=>{(state.cacheKeys ||= []).push(key);return loader();}};
    return original(id);
  };
  m._compile(require('node:fs').readFileSync(file,'utf8'),file);
  return m.exports;
}
const sign=(options={},key=secret)=>jwt.sign({id:1,sid,role:'admin'},key,{expiresIn:60,audience:'ktc-wms:test',...options});
async function invoke(m,token){
  const req={headers:token===undefined?{}:{authorization:'Bearer '+token}};
  let status,body,next=0;
  const res={status(n){status=n;return this;},json(v){body=v;return this;}};
  await m(req,res,()=>{next++;});
  return {status,body,next,user:req.user};
}
for(const name of ['authMiddleware','fastAuthMiddleware']){
 test(name+' authentication error matrix',async(t)=>{
  const previous=process.env.JWT_SECRET;process.env.JWT_SECRET=secret;
  try{
   const scenarios=[
    ['missing',undefined,{},401,'TOKEN_MISSING'],
    ['malformed','not-a-jwt',{},401,'TOKEN_INVALID'],
    ['expired',sign({expiresIn:-1}),{},401,'TOKEN_EXPIRED'],
    ['signature',sign({},'wrong-key'),{},401,'TOKEN_INVALID'],
    ['revoked or missing session',sign(),{revoked:true},401,'SESSION_REPLACED'],
    ['disabled account',sign(),{disabled:true},403,'USER_INACTIVE'],
    ['connection failure',sign(),{sessionError:Object.assign(new Error('private SQL credential'),{code:'ECONNREFUSED'})},503,'AUTH_DATABASE_UNAVAILABLE'],
    ['connection timeout',sign(),{sessionError:Object.assign(new Error('private SQL credential'),{code:'ETIMEDOUT'})},503,'AUTH_DATABASE_UNAVAILABLE'],
    ['pool overload',sign(),{sessionError:new Error('Queue limit reached.')},503,'AUTH_DATABASE_UNAVAILABLE'],
    ['user lookup overload',sign(),{userError:new Error('No connections available.')},503,'AUTH_DATABASE_UNAVAILABLE'],
    ['wrapped transient failure',sign(),{userError:new Error('private SQL credential',{cause:Object.assign(new Error('network'),{code:'ECONNRESET'})})},503,'AUTH_DATABASE_UNAVAILABLE'],
    ['unknown session exception',sign(),{sessionError:new Error('private SQL credential')},500,'AUTH_INTERNAL_ERROR'],
    ['unknown user exception',sign(),{userError:new Error('private SQL credential')},500,'AUTH_INTERNAL_ERROR'],
   ];
   for(const [label,token,flags,status,code] of scenarios)await t.test(label,async()=>{
    const state={sessionCalls:0,...flags};const r=await invoke(load(name,state),token);
    assert.equal(r.status,status);assert.equal(r.body.code,code);assert.equal(r.next,0);assert.equal(r.user,undefined);
    assert.deepEqual(Object.keys(r.body).sort(),['code','message']);assert.doesNotMatch(JSON.stringify(r.body),/private SQL|credential|stack|Queue limit|ECONN/);
    assert.equal(state.sessionCalls, ['missing','malformed','expired','signature'].includes(label)?0:1);
   });
   await t.test('active and concurrent sessions preserve DB role',async()=>{
    const state={sessionCalls:0};const m=load(name,state);
    const responses=await Promise.all(Array.from({length:50},()=>invoke(m,sign())));
    for(const r of responses){assert.equal(r.next,1);assert.equal(r.status,undefined);assert.equal(r.user.role,'worker');assert.equal(r.user.is_super_admin,false);}
    assert.equal(state.sessionCalls,50);
   });
  }finally{if(previous===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=previous;}
 });
}

test('legacy auth lookup never aliases worker IDs or usernames into canonical user cache',async()=>{
 const previous=process.env.JWT_SECRET;process.env.JWT_SECRET=secret;
 try{const state={sessionCalls:0};const middleware=load('authMiddleware',state);
 for(const claims of [{worker_id:1},{username:'fixture'}]){
  const result=await invoke(middleware,jwt.sign({...claims,sid},secret,{expiresIn:60,audience:'ktc-wms:test'}));
  assert.equal(result.next,1);assert.equal(result.user.id,1);
 }
 assert.deepEqual(state.cacheKeys||[],[]);
 await invoke(middleware,sign());assert.deepEqual(state.cacheKeys,[1]);
 }finally{if(previous===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=previous;}
});
