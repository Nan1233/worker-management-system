'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
if (!isMainThread) {
  (async () => {
    try {
      const { buildWorkerSplit } = require('./excelExportContractPatch.v6.cjs');
      const built = await buildWorkerSplit({
        ...workerData,
        onStageTiming: details => parentPort.postMessage({ type: 'stage', details }),
        onTemplateLoaded: details => parentPort.postMessage({ type: 'template', details })
      });
      parentPort.postMessage({ type: 'result', built });
    } catch (error) {
      parentPort.postMessage({ type: 'failure', message: String(error.message || error), code: error.code || null });
    }
  })();
} else {
  function buildInWorker({ appPath, date, payload, onStageTiming, onTemplateLoaded, timeoutMs = 300000 }) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(__filename, { workerData: { appPath, date, payload } });
      let settled = false;
      let callbacks = Promise.resolve();
      const timer = setTimeout(() => finish(Error('Excel worker timeout')), timeoutMs);
      function finish(error, result) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // Wait for the worker to release its isolate before resolving.
        worker.terminate().then(() => error ? reject(error) : resolve(result), reject);
      }
      worker.on('message', msg => {
        if (settled) return;
        if (msg.type === 'stage' || msg.type === 'template') {
          const cb = msg.type === 'stage' ? onStageTiming : onTemplateLoaded;
          if (cb) callbacks = callbacks.then(() => cb(msg.details));
          callbacks.catch(finish);
        } else if (msg.type === 'failure') {
          finish(Object.assign(Error(msg.message), { code: msg.code }));
        } else if (msg.type === 'result') {
          callbacks.then(() => {
            if (settled) return;
            try {
              const result = msg.built;
              for (const f of [result.summary, ...result.processes].filter(Boolean)) {
                if (!(f.buffer instanceof Uint8Array)) throw Error('Invalid Excel worker buffer');
                f.buffer = Buffer.from(f.buffer.buffer, f.buffer.byteOffset, f.buffer.byteLength);
              }
              finish(null, result);
            } catch (error) { finish(error); }
          }, finish);
        }
      });
      worker.once('error', finish);
      worker.once('exit', code => { if (!settled) finish(Error('Excel worker exited before completion: ' + code)); });
    });
  }
  module.exports = { buildInWorker };
}
