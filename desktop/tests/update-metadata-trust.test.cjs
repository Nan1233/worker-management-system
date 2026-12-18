'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {verifyUpdateMetadata}=require('../electron/updateMetadataTrust.cjs');
const pair=crypto.generateKeyPairSync('ed25519'), other=crypto.generateKeyPairSync('ed25519');
const keys={test:pair.publicKey.export({type:'spki',format:'pem'}),production:other.publicKey.export({type:'spki',format:'pem'})};
const feeds={test:'example/test-feed',production:'example/main-feed'};
const artifact='KTC-Production-Control-TEST-Setup.exe',sha512=Buffer.alloc(64,1).toString('base64');
const data={schema:1,appId:'vn.ktc.productioncontrol.test',acceptance:false,environment:'test',repository:feeds.test,channel:'beta',version:'1.2.3-beta.2',artifact,sha512,size:123,expiresAt:2000};
const info={version:data.version,path:artifact,sha512,files:[{url:artifact,sha512,size:123}]};
function envelope(d,key=pair.privateKey){const bytes=Buffer.from(JSON.stringify(d));return {payload:bytes.toString('base64'),signature:crypto.sign(null,bytes,key).toString('base64')};}
const args={info,settings:{owner:'example',repo:'test-feed',channel:'beta'},environment:'test',currentVersion:'1.2.3-beta.1',keys,feeds,now:1000};
test('valid independently signed metadata',()=>assert.equal(verifyUpdateMetadata({...args,envelope:envelope(data)}).version,data.version));
test('wrong signature, missing anchor and tampering fail closed',()=>{
 for(const override of [{envelope:envelope(data,other.privateKey)},{keys:{}},{envelope:{...envelope(data),payload:Buffer.from('{}').toString('base64')}}]) assert.throws(()=>verifyUpdateMetadata({...args,envelope:envelope(data),...override}));
});
test('signed wrong identity, expiry and hash are rejected',()=>{
 for(const change of [{appId:'vn.ktc.productioncontrol'},{acceptance:true},{environment:'production'},{repository:feeds.production},{channel:'latest'},{version:'1.2.4-beta.1'},{expiresAt:999},{sha512:'wrong'},{size:124}]) assert.throws(()=>verifyUpdateMetadata({...args,envelope:envelope({...data,...change})}));
});
test('downgrade, equal version and legacy feed fail',()=>{
 for(const override of [{currentVersion:'1.2.3'},{currentVersion:'1.2.3-beta.3'},{currentVersion:data.version},{feeds:{...feeds,test:'Nan1233/worker-management-system'}}]) assert.throws(()=>verifyUpdateMetadata({...args,envelope:envelope(data),...override}));
});
