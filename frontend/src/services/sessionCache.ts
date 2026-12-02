interface CacheEntry<T> {
  value?: T;
  expiresAt: number;
  pending?: Promise<T>;
}

const entries = new Map<string, CacheEntry<unknown>>();
const STORAGE_PREFIX = "ktc-session-cache:";
const CACHE_SCOPE_KEY = "ktc-session-cache-scope";
let cacheGeneration = 0;
const MAX_MEMORY_CACHE_VALUES = 200;
// Pending requests are not evicted: preserve request coalescing.
function pruneMemoryCache(now: number): void {
  let settled = 0;
  for (const [key, entry] of entries) {
    if (entry.pending) continue;
    if (entry.expiresAt <= now) entries.delete(key);
    else settled += 1;
  }
  if (settled <= MAX_MEMORY_CACHE_VALUES) return;
  for (const [key, entry] of entries) {
    if (entry.pending) continue;
    entries.delete(key);
    if (--settled <= MAX_MEMORY_CACHE_VALUES) break;
  }
}
const MAX_PERSISTED_CACHE_ENTRY_CHARS = 96_000; // Large responses stay in RAM.
const MAX_PERSISTED_CACHE_TOTAL_CHARS = 320_000; // Bound this disposable cache.

/** Remove only disposable KTC session caches. Never inspect or erase offline drafts. */
export function pruneSessionCacheStorage(): void {
  try {
    const now = Date.now();
    const caches: Array<{ key: string; size: number; expiresAt: number }> = [];
    const remove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(STORAGE_PREFIX)) continue;
      const raw = sessionStorage.getItem(key);
      if (!raw) { remove.push(key); continue; }
      try {
        const parsed = JSON.parse(raw) as { expiresAt?: number };
        const expiresAt = Number(parsed?.expiresAt);
        if (!Number.isFinite(expiresAt) || expiresAt <= now ||
            raw.length > MAX_PERSISTED_CACHE_ENTRY_CHARS) remove.push(key);
        else caches.push({ key, size: raw.length + key.length, expiresAt });
      } catch { remove.push(key); }
    }
    for (const key of remove) sessionStorage.removeItem(key);
    // Evict entries nearest expiry, retaining at most ~320K characters.
    let total = caches.reduce((sum, item) => sum + item.size, 0);
    if (total <= MAX_PERSISTED_CACHE_TOTAL_CHARS) return;
    caches.sort((a, b) => a.expiresAt - b.expiresAt);
    for (const item of caches) {
      if (total <= MAX_PERSISTED_CACHE_TOTAL_CHARS) break;
      sessionStorage.removeItem(item.key);
      total -= item.size;
    }
  } catch { /* Cache cleanup is best-effort, never blocks authenticated work. */ }
}


function normalizeScope(scope?: string | null): string {
  const value = String(scope || "").trim();
  return value || "anonymous";
}

function getScope(): string {
  try {
    return normalizeScope(sessionStorage.getItem(CACHE_SCOPE_KEY));
  } catch {
    return "anonymous";
  }
}

function scopedKey(key: string): string {
  return `${getScope()}:${key}`;
}

function storedKey(key: string): string {
  return `${STORAGE_PREFIX}${scopedKey(key)}`;
}

function readStored<T>(key: string): CacheEntry<T> | undefined {
  try {
    const raw = sessionStorage.getItem(storedKey(key));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { value: T; expiresAt: number };
    if (!parsed || parsed.expiresAt <= Date.now()) {
      sessionStorage.removeItem(storedKey(key));
      return undefined;
    }
    return { value: parsed.value, expiresAt: parsed.expiresAt };
  } catch {
    return undefined;
  }
}

function writeStored<T>(key: string, value: T, expiresAt: number): void {
  try {
    const serialized = JSON.stringify({ value, expiresAt });
    if (serialized.length > MAX_PERSISTED_CACHE_ENTRY_CHARS) return;
    pruneSessionCacheStorage();
    sessionStorage.setItem(storedKey(key), serialized);
    pruneSessionCacheStorage();
  } catch {
    // A cache write is optional. Never delete offline drafts to make room.
  }
}

export async function getSessionCached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const generationAtStart = cacheGeneration;
  const scoped = scopedKey(key);
  let current = entries.get(scoped) as CacheEntry<T> | undefined;

  if (!current) {
    current = readStored<T>(key);
    if (current) {
      entries.set(scoped, current);
      pruneMemoryCache(now);
    }
  }

  if (current?.value !== undefined && current.expiresAt > now) {
    return current.value;
  }

  if (current?.pending) return current.pending;
  pruneMemoryCache(now);

  const pending = loader()
    .then((value) => {
      // Nếu người dùng đã đăng xuất/đổi tài khoản trong lúc request chạy,
      // không cho response của tài khoản cũ ghi lại cache của danh tính mới.
      if (generationAtStart !== cacheGeneration || scoped !== scopedKey(key)) return value;
      const expiresAt = Date.now() + ttlMs;
      entries.set(scoped, { value, expiresAt });
      pruneMemoryCache(Date.now());
      writeStored(key, value, expiresAt);
      return value;
    })
    .catch((error) => {
      if (generationAtStart === cacheGeneration && scoped === scopedKey(key)) {
        entries.delete(scoped);
        try { sessionStorage.removeItem(storedKey(key)); } catch { /* noop */ }
      }
      throw error;
    })
    .finally(() => {
      // Prefix invalidation can advance the generation without removing this key.
      // Never keep a settled Promise, or remove a newer request for the same key.
      if (entries.get(scoped)?.pending === pending) entries.delete(scoped);
    });

  entries.set(scoped, { expiresAt: 0, pending });
  return pending;
}

/**
 * Bind all session-cache entries to the authenticated identity/session.
 * Changing scope invalidates in-flight responses from the previous identity.
 */
export function setSessionCacheScope(scope?: string | null): void {
  const next = normalizeScope(scope);
  const previous = getScope();
  if (previous === next) return;

  cacheGeneration += 1;
  entries.clear();
  try {
    sessionStorage.setItem(CACHE_SCOPE_KEY, next);
  } catch { /* noop */ }
}

export function clearSessionCache(prefix?: string): void {
  // Vô hiệu hóa cả những Promise cũ đang chạy, không chỉ dữ liệu đã lưu.
  cacheGeneration += 1;
  const scopePrefix = `${getScope()}:`;

  if (!prefix) {
    for (const key of entries.keys()) {
      if (key.startsWith(scopePrefix)) entries.delete(key);
    }
    try {
      for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
        const key = sessionStorage.key(index);
        if (key?.startsWith(`${STORAGE_PREFIX}${scopePrefix}`)) sessionStorage.removeItem(key);
      }
    } catch { /* noop */ }
    return;
  }

  const scopedPrefix = `${scopePrefix}${prefix}`;
  for (const key of entries.keys()) {
    if (key.startsWith(scopedPrefix)) entries.delete(key);
  }

  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const storageKey = sessionStorage.key(index);
      if (storageKey?.startsWith(`${STORAGE_PREFIX}${scopedPrefix}`)) {
        sessionStorage.removeItem(storageKey);
      }
    }
  } catch { /* noop */ }
}

export function clearAllSessionCaches(): void {
  cacheGeneration += 1;
  entries.clear();
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(STORAGE_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch { /* noop */ }
}
