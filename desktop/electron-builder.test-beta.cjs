'use strict';
const { build } = require('./package.json');
const { resolveOfficialPublication } = require('./scripts/publicationConfig.cjs');
module.exports = { ...build, ...resolveOfficialPublication('test') };
