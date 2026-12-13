'use strict';
// Release default stays off until all writer and disposable-DB gates pass.
// An explicit test-only opt-in cannot be enabled by production requests.
const CAN_PARTICIPATION_DEFAULT = false;
const CAN_PARTICIPATION_WRITERS_READY = CAN_PARTICIPATION_DEFAULT ||
    (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' &&
     process.env?.KTC_TEST_CAN_PARTICIPATION === '1');
module.exports = Object.freeze({CAN_PARTICIPATION_WRITERS_READY});
