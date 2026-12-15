'use strict';

// Separate TEST prereleases from production stable releases on the shared GitHub repo.
function resolveUpdateChannel(environment = 'test', channelOverride = null) {
  const value = String(environment || '').toLowerCase();
  const override = String(channelOverride || '').trim().toLowerCase();
  if (override && !['beta', 'latest'].includes(override)) throw new Error('Unknown desktop update channel');
  if (value === 'test' && override === 'latest') throw new Error('TEST cannot subscribe to stable updates');
  if (value === 'production' && override === 'beta') return { channel: 'beta', allowPrerelease: true };
  if (value === 'test') return { channel: 'beta', allowPrerelease: true };
  if (value === 'production') return { channel: 'latest', allowPrerelease: false };
  throw new Error('Unknown desktop update environment');
}

module.exports = { resolveUpdateChannel };
