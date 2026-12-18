'use strict';

// Separate TEST prereleases and MAIN stable releases across distinct distribution repositories.
function resolveUpdateChannel(environment = 'test', channelOverride = null) {
  const value = String(environment || '').toLowerCase();
  const override = String(channelOverride || '').trim().toLowerCase();
  if (override && !['beta', 'latest'].includes(override)) throw new Error('Unknown desktop update channel');
  if (value === 'test' && override === 'latest') throw new Error('TEST cannot subscribe to stable updates');
  if (value === 'production' && override === 'beta') throw new Error('Production cannot subscribe to beta updates');
  if (value === 'test') return { channel: 'beta', allowPrerelease: true };
  if (value === 'production') return { channel: 'latest', allowPrerelease: false };
  throw new Error('Unknown desktop update environment');
}

function resolveDistributionFeed(environment, channelOverride, feeds) {
  const settings = resolveUpdateChannel(environment, channelOverride);
  const valid = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(value) && !value.split('/').some(p => p === '.' || p === '..');
  if (!feeds || !valid(feeds.test) || !valid(feeds.production) ||
      feeds.test.toLowerCase() === feeds.production.toLowerCase() ||
      [feeds.test, feeds.production].some(value => value.toLowerCase() === 'nan1233/worker-management-system')) {
    throw new Error('Isolated distribution repositories required');
  }
  const [owner, repo] = feeds[environment].split('/');
  return { ...settings, provider: 'github', owner, repo };
}
module.exports = { resolveUpdateChannel, resolveDistributionFeed };
