'use strict';
const crypto = require('node:crypto');
const testPair = crypto.generateKeyPairSync('ed25519');
const mainPair = crypto.generateKeyPairSync('ed25519');
const publicKey = pair => pair.publicKey.export({type:'spki',format:'pem'});
const env = {
  KTC_TEST_DISTRIBUTION_REPOSITORY:'example/test-feed',
  KTC_MAIN_DISTRIBUTION_REPOSITORY:'example/main-feed',
  KTC_TEST_UPDATE_PUBLIC_KEY:publicKey(testPair),
  KTC_MAIN_UPDATE_PUBLIC_KEY:publicKey(mainPair),
  KTC_TEST_SIGNER_THUMBPRINT:'A'.repeat(40),
  KTC_MAIN_SIGNER_THUMBPRINT:'B'.repeat(40),
};
function loadBuilder(name) {
  const old = Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try {
    Object.assign(process.env,env);
    const file=require.resolve('../'+name);
    delete require.cache[file];
    return require(file);
  } finally {
    for(const [k,v] of Object.entries(old)) {
      if(v===undefined) delete process.env[k]; else process.env[k]=v;
    }
  }
}
module.exports={env,loadBuilder};
