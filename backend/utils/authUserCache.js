const profile = require('./submitProfiler');
const { TtlCache } = require("./cache");

const authUserCache = new TtlCache({ maxEntries: 1000 });
const pendingLoads = new Map();
// Retain the diagnostic export for compatibility; no per-user tombstones needed.
const invalidationEpochs = new Map();
const defaultAuthCacheTtl =
  String(process.env.NODE_ENV || '').toLowerCase() === 'production'
    ? 15_000
    : 60_000;
const AUTH_USER_TTL_MS = Math.max(
  5_000,
  Number(process.env.AUTH_USER_CACHE_TTL_MS || defaultAuthCacheTtl),
);

function keyFor(userId) {
  return `auth-user:${Number(userId)}`;
}

function normalizeAuthUser(user) {
  if (!user) return null;
  return {
    id: Number(user.id),
    username: user.username,
    role: String(user.role || "").trim().toLowerCase(),
    status: user.status,
    worker_id: user.worker_id ? Number(user.worker_id) : null,
    worker_code: user.worker_code ? String(user.worker_code).trim() : null,
    worker_status: user.worker_status || null,
    database_name: user.database_name || null,
  };
}

function getCachedAuthUser(userId) {
  return authUserCache.get(keyFor(userId));
}

function setCachedAuthUser(user, ttlMs = AUTH_USER_TTL_MS) {
  const normalized = normalizeAuthUser(user);
  if (!normalized?.id) return;
  const cacheKey = keyFor(normalized.id);
  pendingLoads.delete(cacheKey);
  authUserCache.set(cacheKey, normalized, ttlMs);
}

function deleteCachedAuthUser(userId) {
  const cacheKey = keyFor(userId);
  authUserCache.delete(cacheKey);
  pendingLoads.delete(cacheKey);
  // The identity of the pending Promise is the invalidation fence.
}

async function getOrLoadAuthUser(userId, loader) {
  const cacheKey = keyFor(userId);
  const cached = authUserCache.get(cacheKey);
  if (cached) { profile.count('cache_hit'); return cached; }

  if (pendingLoads.has(cacheKey)) { profile.count('cache_join'); return pendingLoads.get(cacheKey); }
  profile.count('cache_miss');

  const pending = Promise.resolve()
    .then(loader)
    .then((user) => {
      const normalized = normalizeAuthUser(user);
      if (pendingLoads.get(cacheKey) !== pending) {
        // An invalidated load must not authorize its original waiters either.
        // Do not replay the invalidated loader: it may retain a stale request snapshot.
        // Fail closed; a subsequent request can load a fresh identity.
        return null;
      }
      if (normalized) {
        authUserCache.set(cacheKey, normalized, AUTH_USER_TTL_MS);
      }
      return normalized;
    })
    .finally(() => {
      if (pendingLoads.get(cacheKey) === pending) pendingLoads.delete(cacheKey);
    });

  pendingLoads.set(cacheKey, pending);
  return pending;
}

module.exports = {
  AUTH_USER_TTL_MS,
  getCachedAuthUser,
  setCachedAuthUser,
  deleteCachedAuthUser,
  getOrLoadAuthUser,
  _test: { keyFor, normalizeAuthUser, invalidationEpochs, pendingLoads },
};
