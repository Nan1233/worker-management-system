'use strict';

// Production output always counts every declared NG defect, including KQD.
function safeQuantity(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function calculateProductionOutput({ ok = 0, defects = [], processCode } = {}) {
  if (String(processCode || '').trim().toUpperCase() === 'CAN') {
    const { quantityUnits } = require('./productionMetricPrimitives.cjs');
    const okUnits = quantityUnits(ok, 'CAN');
    const ngUnits = (Array.isArray(defects) ? defects : []).reduce((sum,item)=>sum+quantityUnits(item?.quantity ?? 0,'CAN'),0);
    return {ttOk:okUnits/100,totalNg:ngUnits/100,countedNg:ngUnits/100,actualOutput:(okUnits+ngUnits)/100};
  }
  const ttOk = safeQuantity(ok);
  const totalNg = (Array.isArray(defects) ? defects : [])
    .reduce((sum, item) => sum + safeQuantity(item?.quantity), 0);
  return {
    totalNg,
    countedNg: totalNg,
    actualOutput: ttOk + totalNg,
    ttOk
  };
}

module.exports = { calculateProductionOutput };
