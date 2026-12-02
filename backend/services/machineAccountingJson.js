'use strict';

// Machine accounting accepts stored JSON and already-decoded arrays.
// Malformed or non-array values are treated as empty details, as before.
const { parseJsonArray } = require('../../shared/productionMetricPrimitives.cjs');

module.exports = { parseJsonArray };
