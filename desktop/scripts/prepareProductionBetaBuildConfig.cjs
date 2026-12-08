'use strict';

const fs = require('node:fs');
const path = require('node:path');

function merge(target, source) {
  const result = { ...target };
  for (const [key, value] of Object.entries(source || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      result[key] = merge(
        result[key] && typeof result[key] === 'object' ? result[key] : {},
        value
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

const mode = process.argv[2];
if (!['signed-beta', 'unsigned-internal'].includes(mode)) {
  throw new Error('Expected mode: signed-beta or unsigned-internal');
}

const packageJson = require('../package.json');
const production = require('../electron-builder.production-beta.json');
const unsigned = require('../electron-builder.production-beta-unsigned.json');

if (!packageJson.build || !packageJson.build.directories || !packageJson.build.nsis) {
  throw new Error('package.json is missing required Electron Builder build configuration');
}

let config = merge(packageJson.build, production);
if (mode === 'unsigned-internal') {
  const unsignedOverrides = { ...unsigned };
  delete unsignedOverrides.extends;
  config = merge(config, unsignedOverrides);
}

if (config.directories?.output !== 'release') {
  throw new Error('Production Beta build must output to desktop/release');
}
if (config.nsis?.artifactName !== 'KTC-Production-Control-Setup.exe') {
  throw new Error('Production Beta Setup artifact name is not the expected company name');
}
if (config.extraMetadata?.ktcDeploymentEnvironment !== 'production' ||
    config.extraMetadata?.ktcUpdateChannel !== 'beta') {
  throw new Error('Production Beta deployment metadata is missing or incorrect');
}

const output = path.join(__dirname, '..', 'electron-builder.generated.production-beta.json');
fs.writeFileSync(output, JSON.stringify(config, null, 2) + '\n');
console.log(`Generated ${mode} Electron Builder config: ${path.relative(process.cwd(), output)}`);
