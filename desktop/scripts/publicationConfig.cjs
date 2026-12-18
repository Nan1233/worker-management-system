'use strict';
const crypto = require('node:crypto');

function resolvePublication(environment, env = process.env, channel) {
  const channels = { test: 'beta', production: 'latest' };
  if (!Object.hasOwn(channels, environment)) throw new Error('Invalid publication environment');
  const expected = channels[environment];
  if (channel !== undefined && channel !== expected) throw new Error('Invalid publication channel');
  const feeds = {
    test: env.KTC_TEST_DISTRIBUTION_REPOSITORY,
    production: env.KTC_MAIN_DISTRIBUTION_REPOSITORY
  };
  for (const value of Object.values(feeds)) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(value)
        || value.split('/').some(part => part === '.' || part === '..')
        || value.toLowerCase() === 'nan1233/worker-management-system') {
      throw new Error('Missing or invalid distribution repository');
    }
  }
  if (feeds.test.toLowerCase() === feeds.production.toLowerCase()) {
    throw new Error('Distribution repositories must be distinct');
  }
  const [owner, repo] = feeds[environment].split('/');
  return {
    publish: [{ provider: 'github', owner, repo, channel: expected }],
    extraMetadata: {
      ktcDeploymentEnvironment: environment,
      ktcUpdateChannel: expected,
      ktcDistributionFeeds: feeds
    }
  };
}

// Only official builder profiles require independent trust configuration.
function resolveTrustConfiguration(env = process.env) {
  const keys = {}, pins = {};
  for (const [environment, prefix] of [['test', 'TEST'], ['production', 'MAIN']]) {
    const value = env['KTC_' + prefix + '_UPDATE_PUBLIC_KEY'];
    let key;
    try {
      // Public SPKI PEM only; never package a private key.
      if (typeof value !== 'string' || !value.trim().startsWith('-----BEGIN PUBLIC KEY-----')) throw new Error();
      key = crypto.createPublicKey(value);
      if (key.asymmetricKeyType !== 'ed25519') throw new Error();
    } catch { throw new Error('Missing or invalid ' + prefix + ' update public key'); }
    keys[environment] = key.export({ type: 'spki', format: 'pem' });
    const pin = env['KTC_' + prefix + '_SIGNER_THUMBPRINT'];
    if (!/^[a-f0-9]{40}$/i.test(pin || '')) throw new Error('Missing or invalid ' + prefix + ' signer pin');
    pins[environment] = pin.toUpperCase();
  }
  if (keys.test === keys.production || pins.test === pins.production) throw new Error('Independent trust keys and signer pins required');
  return { ktcUpdateTrustKeys: keys, ktcUpdateSignerPins: pins };
}
function resolveOfficialPublication(environment, env = process.env) {
  const config = resolvePublication(environment, env);
  return { ...config, asar: true, forceCodeSigning: true,
    extraMetadata: { ...config.extraMetadata, ktcOfficialAppId: environment==='test'?'vn.ktc.productioncontrol.test':'vn.ktc.productioncontrol', ...resolveTrustConfiguration(env) } };
}
module.exports = { resolvePublication, resolveTrustConfiguration, resolveOfficialPublication };
