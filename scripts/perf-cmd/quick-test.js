import http from 'k6/http';
import {check,sleep} from 'k6';
import {Trend,Counter} from 'k6/metrics';
import {SharedArray} from 'k6/data';
const local=__ENV.KTC_MODE==='local';
const auth=!!__ENV.KTC_TOKEN_FILE;
const tokens=auth?new SharedArray('test tokens',()=>JSON.parse(open(__ENV.KTC_TOKEN_FILE))):[];
const users=Number(__ENV.KTC_USERS||400);
if(!Number.isInteger(users)||users<1||users>400)throw Error('KTC_USERS must be 1..400');
if(auth&&(!local||tokens.length<users||new Set(tokens).size!==tokens.length))throw Error('Authenticated load requires distinct local test tokens');
if(!local&&__ENV.KTC_CONFIRM!=='AUTHORIZED_TEST_ONLY')throw Error('Confirm authorized TEST load first');
const origin=local?'http://127.0.0.1:19080':'https://ktc-be-test.nan978971.workers.dev';
const fe='https://ktc-fe-test.nan978971.workers.dev/';
const routes=auth?['/api/production-temp/my','/api/auth/session','/api/system/notifications/unread-count']:['/api/health/ready'];
const latency=new Trend('ktc_end_to_end_ms',true);
const failures=new Counter('ktc_failures');
const thresholds={checks:[{threshold:'rate==1',abortOnFail:false}],http_req_failed:[{threshold:'rate<0.05',abortOnFail:true,delayAbortEval:'15s'},'rate==0'],ktc_end_to_end_ms:['max<=3000']};
for(const route of routes)thresholds['ktc_end_to_end_ms{operation:'+route+'}']=['max<=3000'];
if(!local)thresholds['ktc_end_to_end_ms{operation:frontend}']=['max<=3000'];
export const options={stages:[{duration:'10s',target:Math.min(50,users)},{duration:'10s',target:Math.min(100,users)},{duration:'10s',target:Math.min(200,users)},{duration:'10s',target:users},{duration:'30s',target:users},{duration:'5s',target:0}],gracefulRampDown:'10s',summaryTrendStats:['min','avg','med','p(95)','p(99)','max'],thresholds};
function measure(url,operation,token){
 const start=Date.now();
 const r=http.get(url,{headers:token?{Authorization:'Bearer '+token}:{},tags:{operation},timeout:'10s',redirects:0});
 latency.add(Date.now()-start,{operation});
 const ok=check(r,{'HTTP 200 and valid response':x=>{if(x.status!==200)return false;if(!auth||operation==='frontend')return true;try{return x.json('success')===true}catch{return false}}},{operation});
 if(!ok)failures.add(1,{operation});
}
export default function(){
 if(!local)measure(fe,'frontend',null);
 const route=routes[(__ITER+__VU)%routes.length];
 measure(origin+route,route,auth?tokens[__VU-1]:null);
 sleep(15);
}
export function handleSummary(data){
 const lines=['KTC QUICK PERFORMANCE','Mode: '+(local?'local':'deployed TEST')+'; max VUs: '+users,'Only HTTP read requests; MAX includes client request wait.'];
 for(const [name,m] of Object.entries(data.metrics)){if(name.startsWith('ktc_end_to_end_ms')||['http_reqs','http_req_failed','checks','ktc_failures'].includes(name))lines.push(name+': '+JSON.stringify(m.values));}
 return {stdout:lines.join('\n')+'\n','ktc-quick-result.json':JSON.stringify(data,null,2)};
}
