'use strict';
const base = require('./electron-builder.production.json');
const { resolveOfficialPublication } = require('./scripts/publicationConfig.cjs');
module.exports = { ...base, ...resolveOfficialPublication('production'), forceCodeSigning: true };
