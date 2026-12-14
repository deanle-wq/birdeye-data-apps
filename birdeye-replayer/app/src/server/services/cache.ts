import { createHash } from "node:crypto";
import { cacheTtlMs, resultCacheMax, TtlLru } from "../ttl-lru";

/**
 * Promise cache for built results (token charts, tag sets, token contexts),
 * keyed per API key so one key's results never serve another. Bounded: each
 * entry lives CACHE_TTL_SECONDS and the least recently used go first past
 * resultCacheMax() entries.
 */
const store = new TtlLru<Promise<unknown>>(resultCacheMax);

export function cached<T>(apiKey: string, key: string, build: () => Promise<T>): Promise<T> {
  const full = `${createHash("sha256").update(apiKey).digest("hex").slice(0, 12)}:${key}`;
  const held = store.get(full);
  if (held) return held as Promise<T>;
  const value = build();
  store.set(full, value, cacheTtlMs());
  value.catch(() => store.deleteIf(full, value));
  return value;
}

/** Results held in this server instance's cache (for tests). */
export function cachedResults(): number {
  return store.size;
}
