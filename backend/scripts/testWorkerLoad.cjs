'use strict';
// Read-only load runner. Never run against MAIN; no logins, writes, or automatic retries.
const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');
const TEST_ORIGIN = 'https://ktc-be-test.nan978971.workers.dev';
const ROUTES = ['/api/production-temp/my', '/api/system/notifications/unread-count', '/api/auth/session'];
function integer(value, fallback, max) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error('Invalid load setting');
  return n;
}
function validateOrigin(value, confirmed) {
  const u = new URL(value);
  if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Use an origin only');
  if (u.origin === TEST_ORIGIN && confirmed === 'ISOLATED_TEST_ONLY') return u.origin;
  if (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return u.origin;
  throw new Error('Only localhost or explicitly confirmed isolated TEST allowed');
}
function loadTokens(file, count, now = Date.now()) {
  const tokens = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(tokens) || tokens.length < count) throw new Error('Insufficient distinct test worker tokens');
  const ids = new Set();
  return tokens.slice(0, count).map(token => {
    if (typeof token !== 'string' || token.split('.').length !== 3) throw new Error('Invalid token fixture');
    let payload;
    try { payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); }
    catch { throw new Error('Invalid token fixture'); }
    if (!Number.isSafeInteger(Number(payload.id)) || Number(payload.id) <= 0 || payload.role !== 'worker' || ids.has(Number(payload.id)) || !Number.isFinite(payload.exp) || payload.exp * 1000 <= now) throw new Error('Use distinct, unexpired worker identities');
    ids.add(Number(payload.id));
    // JWT parsing is only fixture validation; the server still authenticates each token.
    return token;
  });
}
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a,b)=>a-b);
  return Math.round(sorted[Math.ceil(sorted.length*p)-1]);
}
async function request(origin, route, token) {
  const start = performance.now();
  let status;
  try {
    const response = await fetch(origin+route, {headers:{authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000)});
    status = String(response.status);
    const body = await response.json();
    if (response.ok && body?.success !== true) status = 'INVALID_PAYLOAD';
  } catch (e) {
    if (!status || /^2/.test(status)) status = e?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_OR_PAYLOAD';
  }
  return {status,ms:performance.now()-start};
}
async function run({origin,tokens,durationSec,thinkMs=15000,windowMs=30000,requestFn=request}) {
  const stats = new Map();
  let stop = false, stoppedReason = null, total = 0, failures = 0, windowTotal = 0, windowFailures = 0;
  let windowStart = performance.now();
  const start = performance.now(), deadline = start + durationSec*1000;
  function record(route,r) {
    const item = stats.get(route) || {statuses:{},ok:[],all:[]};
    item.statuses[r.status]=(item.statuses[r.status]||0)+1;
    item.all.push(r.ms);
    const ok = /^2\d\d$/.test(r.status);
    if(ok) item.ok.push(r.ms); else { failures++; windowFailures++; }
    stats.set(route,item); total++; windowTotal++;
    if (['401','403'].includes(r.status)) { stop=true; stoppedReason='AUTH_OR_PERMISSION'; }
    if (performance.now()-windowStart >= windowMs && windowTotal >= 20) {
      if(windowFailures/windowTotal > .05) {stop=true;stoppedReason ||= 'ERROR_RATE_OVER_5_PERCENT';}
      windowStart=performance.now(); windowTotal=0; windowFailures=0;
    }
  }
  await Promise.all(tokens.map(async(token,i)=>{
    await sleep(Math.floor(Math.random()*Math.min(thinkMs,5000)));
    let n=i;
    while(!stop && performance.now()<deadline) {
      const route=ROUTES[n++%ROUTES.length];
      record(route,await requestFn(origin,route,token));
      if (!stop) await sleep(Math.min(Math.max(0,deadline-performance.now()),thinkMs+Math.floor(Math.random()*thinkMs/2)));
    }
  }));
  const byRoute=Object.fromEntries([...stats].map(([route,s])=>[route,{requests:s.all.length,statuses:s.statuses,minMs:Math.floor(s.all.reduce((a,b)=>Math.min(a,b),Infinity)),avgMs:Math.round(s.all.reduce((a,b)=>a+b,0)/s.all.length),p50Ms:percentile(s.all,.5),p95Ms:percentile(s.all,.95),p99Ms:percentile(s.all,.99),maxMs:Math.ceil(s.all.reduce((a,b)=>Math.max(a,b),0)),successfulMaxMs:s.ok.length?Math.ceil(s.ok.reduce((a,b)=>Math.max(a,b),0)):null,timeouts:s.statuses.TIMEOUT||0,successfulP95Ms:percentile(s.ok,.95)}]));
  const errorRate=total?failures/total:1;
  return {users:tokens.length,durationSec:Math.round((performance.now()-start)/1000),requests:total,failures,errorRate,maxMs:total?Math.max(...Object.values(byRoute).map(x=>x.maxMs)):null,timeouts:Object.values(byRoute).reduce((n,x)=>n+x.timeouts,0),requestsPerSec:Math.round(total/Math.max(.001,(performance.now()-start)/1000)*100)/100,stoppedReason,byRoute,pass:!stop&&total>0&&errorRate<=.001&&Object.keys(byRoute).length===ROUTES.length&&Object.values(byRoute).every(x=>x.successfulP95Ms!==null&&x.successfulP95Ms<=1500)};
}
async function main(){
  const origin=validateOrigin(process.env.KTC_LOAD_ORIGIN || 'http://127.0.0.1:19080',process.env.KTC_LOAD_CONFIRM);
  const users=integer(process.env.KTC_LOAD_USERS,10,400);
  const durationSec=integer(process.env.KTC_LOAD_DURATION_SEC,30,1800);
  const file=process.env.KTC_LOAD_TOKEN_FILE;
  if(!file) throw new Error('Provide a private token fixture outside the repository');
  const tokens=loadTokens(file,users);
  const result=await run({origin,tokens,durationSec});
  console.log(JSON.stringify(result,null,2));
  if(!result.pass) process.exitCode=1;
}
if(require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={validateOrigin,loadTokens,percentile,run};
