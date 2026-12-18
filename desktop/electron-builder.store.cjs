'use strict';
const { build } = require('./package.json');
const required = (key) => {
  const value = String(process.env[key] || '').trim();
  if (!value) throw new Error('Missing Partner Center setting: ' + key);
  return value;
};
module.exports = {
  ...build,
  appId: 'vn.ktc.productioncontrol',
  productName: 'KTC Production Control',
  nsis: { ...build.nsis, shortcutName: 'KTC Production Control', artifactName: 'KTC-Production-Control-Setup.exe' },
  portable: { ...build.portable, artifactName: 'KTC-Production-Control.exe' },
  dmg: { ...build.dmg, artifactName: 'KTC-Production-Control-${version}-${arch}.dmg' },
  directories: { ...build.directories, output: 'release-store' },
  asar: true,
  publish: null,
  extraMetadata: { ktcDeploymentEnvironment: 'test', ktcBundledFrontend: true, ktcStoreDistribution: true },
  win: { ...build.win, target: [{ target: 'appx', arch: ['x64'] }] },
  appx: {
    identityName: required('KTC_STORE_IDENTITY_NAME'),
    publisher: required('KTC_STORE_PUBLISHER'),
    publisherDisplayName: required('KTC_STORE_PUBLISHER_DISPLAY_NAME'),
    applicationId: required('KTC_STORE_APPLICATION_ID'),
    displayName: 'KTC Production Control',
    artifactName: 'KTC-Store-TEST-${version}-${arch}.${ext}'
  }
};
