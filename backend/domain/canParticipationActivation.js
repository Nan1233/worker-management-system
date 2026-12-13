'use strict';
// Release default stays off until all writer and disposable-DB gates pass.
// An explicit test-only opt-in cannot be enabled by production requests.
const CAN_PARTICIPATION_DEFAULT = false;
const CAN_PARTICIPATION_WRITERS_READY = CAN_PARTICIPATION_DEFAULT ||
    (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' &&
     process.env?.KTC_TEST_CAN_PARTICIPATION === '1');
const EP_PARTICIPATION_WRITERS_READY = typeof process !== 'undefined' && process.env?.NODE_ENV === 'test' && process.env?.KTC_TEST_EP_PARTICIPATION === '1';
function participationReady(id,code) {
 const p=String(code??'').trim().toUpperCase(),n=Number(id);
 return (CAN_PARTICIPATION_WRITERS_READY && (p==='CAN'||[8,60002].includes(n))) ||
   (EP_PARTICIPATION_WRITERS_READY && (p==='EP'||[7,60003].includes(n)));
}
module.exports = Object.freeze({CAN_PARTICIPATION_WRITERS_READY,EP_PARTICIPATION_WRITERS_READY,participationReady});
