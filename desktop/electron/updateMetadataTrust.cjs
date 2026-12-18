'use strict';
const crypto = require('node:crypto');
const https = require('node:https');
const { resolveDistributionFeed } = require('./updateChannel.cjs');
function versionParts(version, environment) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.(0|[1-9]\d*))?$/.exec(version);
  if (!match || (environment === 'test') !== (match[4] !== undefined)) throw new Error('Invalid update version');
  return match.slice(1).map(v => v === undefined ? 0n : BigInt(v));
}
function newer(candidate,current,environment) {
  const a=versionParts(candidate,environment);
  // A TEST installation may have an older stable-numbered local build.
  const b=versionParts(current,current.includes('-beta.')?'test':'production');
  for(let i=0;i<3;i++) if(a[i]!==b[i]) return a[i]>b[i];
  // SemVer: a prerelease of an already-installed stable core is older.
  if(environment==='test'&&!current.includes('-beta.')) return false;
  if(environment==='production'&&current.includes('-beta.')) return true;
  if(a[3]!==b[3]) return a[3]>b[3];
  return false;
}
function requireTrustKey(keys,environment) {
  if (!['test','production'].includes(environment) || !keys?.[environment]) throw new Error('Missing independent update trust anchor');
  const key=crypto.createPublicKey(keys[environment]);
  const other=crypto.createPublicKey(keys[environment==='test'?'production':'test']);
  if(key.asymmetricKeyType!=='ed25519'||other.asymmetricKeyType!=='ed25519'||key.equals(other)) throw new Error('Invalid isolated trust anchors');
  return key;
}
function verifyUpdateMetadata({envelope,info,settings,environment,currentVersion,keys,feeds,now=Date.now()}) {
  const key=requireTrustKey(keys,environment);
  const feed=resolveDistributionFeed(environment,settings.channel,feeds);
  if(feed.owner!==settings.owner||feed.repo!==settings.repo) throw new Error('Invalid feed');
  if(!envelope || typeof envelope.payload!=='string'||typeof envelope.signature!=='string'||envelope.payload.length>65536) throw new Error('Missing signed metadata');
  const bytes=Buffer.from(envelope.payload,'base64');
  if(!crypto.verify(null,bytes,key,Buffer.from(envelope.signature,'base64'))) throw new Error('Invalid metadata signature');
  const data=JSON.parse(bytes.toString('utf8'));
  const installer=environment==='test'?'KTC-Production-Control-TEST-Setup.exe':'KTC-Production-Control-Setup.exe';
  if(data.schema!==1||data.appId!==(environment==='test'?'vn.ktc.productioncontrol.test':'vn.ktc.productioncontrol')||data.acceptance!==false||data.environment!==environment||data.repository!==settings.owner+'/'+settings.repo||data.channel!==settings.channel||data.version!==info.version||!newer(data.version,currentVersion,environment)||!Number.isSafeInteger(data.expiresAt)||data.expiresAt<=now||data.expiresAt>now+30*86400000) throw new Error('Invalid signed update identity');
  if(!Array.isArray(info.files)||info.files.length!==1||data.artifact!==installer||info.files[0].url!==installer||info.path!==installer||data.sha512!==info.files[0].sha512||data.sha512!==info.sha512||! /^[A-Za-z0-9+/]{86}==$/.test(data.sha512)||!Number.isSafeInteger(data.size)||data.size<=0||data.size!==info.files[0].size) throw new Error('Invalid signed artifact metadata');
  return Object.freeze(data);
}
function fetchSignedMetadata(settings,version) {
  versionParts(version,settings.channel==='beta'?'test':'production');
  const url='https://github.com/'+settings.owner+'/'+settings.repo+'/releases/download/v'+version+'/ktc-update-trust.json';
  function request(target,remaining) {
    return new Promise((resolve,reject)=>{
      const parsed=new URL(target);
      if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port||!['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(parsed.hostname)) return reject(new Error('Untrusted metadata endpoint'));
      const req=https.get(parsed,{timeout:10000},res=>{
        if([301,302,303,307,308].includes(res.statusCode)&&remaining>0&&res.headers.location){res.resume();return resolve(request(new URL(res.headers.location,parsed).href,remaining-1));}
        if(res.statusCode!==200){res.resume();return reject(new Error('Signed metadata unavailable'));}
        let size=0;const chunks=[];
        res.on('data',chunk=>{size+=chunk.length;if(size>131072)res.destroy(new Error('Metadata too large'));else chunks.push(chunk);});
        res.on('error',reject);
        res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch(error){reject(error);}});
      });
      req.on('timeout',()=>req.destroy(new Error('Metadata timeout')));
      req.on('error',reject);
    });
  }
  return request(url,3);
}
module.exports={verifyUpdateMetadata,fetchSignedMetadata,requireTrustKey};
