'use strict';

const path = require('node:path');
const { checkBundleSize } = require('../frontend/scripts/checkBundleSize.cjs');

// Preserve the legacy root dist target; canonical frontend builds use frontend/dist.
if (require.main === module) checkBundleSize(path.join(__dirname, '..', 'dist'));
