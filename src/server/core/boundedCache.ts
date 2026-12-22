export interface BoundedCacheOptions {
  maxEntries: number;
  ttlMs: number;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

export interface BoundedCache<K, V> {
  get(key: K): V | undefined;
  set(key: K, value: V, ttlOverrideMs?: number): void;
  has(key: K): boolean;
  delete(key: K): boolean;
  clear(): void;
  readonly size: number;
  entries(): IterableIterator<[K, V]>;
  values(): IterableIterator<V>;
  keys(): IterableIterator<K>;
}

/**
 * Pure in-memory cache with max entry cap (LRU insertion order) and TTL expiry.
 * Evicts expired entries on read and write. Never use for live state (abort
 * controllers, in-flight promises, mutex chains, active workers/sockets).
 */
export function createBoundedCache<K, V>(options: BoundedCacheOptions): BoundedCache<K, V> {
  const maxEntries = Math.max(1, Math.floor(options.maxEntries));
  const ttlMs = Math.max(1, Math.floor(options.ttlMs));
  const store = new Map<K, CacheEntry<V>>();

  const pruneExpired = (now: number): void => {
    for (const [k, entry] of store.entries()) {
      if (now >= entry.expiresAt) {
        store.delete(k);
      }
    }
  };

  const enforceCap = (): void => {
    while (store.size > maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
    }
  };

  return {
    get(key: K): V | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      const now = Date.now();
      if (now >= entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },

    set(key: K, value: V, ttlOverrideMs?: number): void {
      const now = Date.now();
      pruneExpired(now);
      const effectiveTtl = ttlOverrideMs !== undefined ? Math.max(1, Math.floor(ttlOverrideMs)) : ttlMs;
      store.delete(key);
      store.set(key, { value, expiresAt: now + effectiveTtl });
      enforceCap();
    },

    has(key: K): boolean {
      const entry = store.get(key);
      if (!entry) return false;
      if (Date.now() >= entry.expiresAt) {
        store.delete(key);
        return false;
      }
      return true;
    },

    delete(key: K): boolean {
      return store.delete(key);
    },

    clear(): void {
      store.clear();
    },

    get size(): number {
      pruneExpired(Date.now());
      return store.size;
    },

    *entries(): IterableIterator<[K, V]> {
      const now = Date.now();
      for (const [k, entry] of Array.from(store.entries())) {
        if (now >= entry.expiresAt) {
          store.delete(k);
          continue;
        }
        yield [k, entry.value];
      }
    },

    *values(): IterableIterator<V> {
      const now = Date.now();
      for (const [k, entry] of Array.from(store.entries())) {
        if (now >= entry.expiresAt) {
          store.delete(k);
          continue;
        }
        yield entry.value;
      }
    },

    *keys(): IterableIterator<K> {
      const now = Date.now();
      for (const [k, entry] of Array.from(store.entries())) {
        if (now >= entry.expiresAt) {
          store.delete(k);
          continue;
        }
        yield k;
      }
    },
  };
}
