'use strict';
const {createHmac,timingSafeEqual,randomUUID}=require('node:crypto');
const TTL_MS=5*60*1000;
const validMonth=s=>typeof s==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const validTimestamp=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/.test(s);
const fail=()=>Object.assign(Error('Snapshot Excel không hợp lệ hoặc đã hết hạn.'),{code:'EXCEL_SNAPSHOT_INVALID',statusCode:400});
function mac(body,secret){if(typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Object.assign(Error('Excel snapshot signing key unavailable'),{code:'EXCEL_SNAPSHOT_UNAVAILABLE',statusCode:503});return createHmac('sha256',secret).update('ktc-excel-snapshot:v1:'+body).digest();}
function issueSnapshot({actorId,yearMonth,codes,timestamp,secret,now=Date.now()}){
 if(!Number.isSafeInteger(actorId)||actorId<1||!validMonth(yearMonth)||!validTimestamp(timestamp)||!Array.isArray(codes)||!codes.length||codes.length>10||new Set(codes).size!==codes.length||codes.some(c=>typeof c!=='string'||!/^[A-Z0-9]{1,12}$/.test(c)))throw fail();
 const body=Buffer.from(JSON.stringify({v:1,id:randomUUID(),actorId,yearMonth,codes:[...codes].sort(),timestamp,iat:now,exp:now+TTL_MS})).toString('base64url');
 return body+'.'+mac(body,secret).toString('base64url');
}
function verifySnapshot({token,actorId,yearMonth,processCode,secret,now=Date.now()}){
 if(typeof token!=='string'||token.length>2048||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token))throw fail();
 const [body,sig]=token.split('.');const actual=Buffer.from(sig,'base64url'),expected=mac(body,secret);
 if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw fail();
 let p;try{p=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{throw fail();}
 if(p?.v!==1||p.actorId!==actorId||p.yearMonth!==yearMonth||!validMonth(p.yearMonth)||!validTimestamp(p.timestamp)||!Array.isArray(p.codes)||!p.codes.includes(processCode)||!Number.isSafeInteger(p.iat)||!Number.isSafeInteger(p.exp)||p.exp-p.iat!==TTL_MS||now<p.iat||now>=p.exp)throw fail();
 return p;
}
module.exports={issueSnapshot,verifySnapshot,TTL_MS};
