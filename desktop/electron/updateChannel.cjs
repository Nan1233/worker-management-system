'use strict';

// Keep deployment environment (FE/API endpoints) independent from the updater feed.
// TEST defaults to beta; Production defaults to stable unless explicitly overridden.
function resolveUpdateChannel(environment = 'test', channelOverride = null) {
  const value = String(environment || '').toLowerCase();
  if (!['test', 'production'].includes(value)) {
    throw new Error('Unknown desktop update environment');
  }

  const override = String(channelOverride || '').trim().toLowerCase();
  if (override) {
    if (override === 'beta') return { channel: 'beta', allowPrerelease: true };
    if (override === 'latest') return { channel: 'latest', allowPrerelease: false };
    throw new Error('Unknown desktop update channel');
  }

  if (value === 'test') return { channel: 'beta', allowPrerelease: true };
  return { channel: 'latest', allowPrerelease: false };
}

module.exports = { resolveUpdateChannel };
