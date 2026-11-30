'use strict';
// No shared request-scoped promises or I/O handles in Workers. A concurrent
// readiness request sees not-ready and can retry instead of duplicating startup.
function createRuntimeInitializationGate(state, initialize) {
  return async function initializeOnce() {
    if (state.ready || state.initializing) return false;
    state.initializing = true;
    try {
      await initialize();
      return true;
    } finally {
      state.initializing = false;
    }
  };
}
module.exports = { createRuntimeInitializationGate };
