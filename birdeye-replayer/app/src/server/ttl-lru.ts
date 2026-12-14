/**
 * A bounded in-process cache: every entry expires after its TTL, and past
 * `maxEntries` the least recently used entry is dropped first. A Map keeps
 * insertion order, so a hit moves its key to the end and eviction takes
 * from the front.
 */
export class TtlLru<V> {
  private readonly entries = new Map<string, { expiresAt: number; value: V }>();
  private lastSweep = 0;

  constructor(private readonly maxEntries: () => number) {}

  get size(): number {
    return this.entries.size;
  }

  get(key: string, now = Date.now()): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    if (entry.expiresAt <= now) return undefined;
    this.entries.set(key, entry);
    return entry.value;
  }

  /** A TTL of 0 (or less) stores nothing, as CACHE_TTL_SECONDS=0 always meant. */
  set(key: string, value: V, ttlMs: number, now = Date.now()): void {
    this.entries.delete(key);
    if (!(ttlMs > 0)) return;
    this.entries.set(key, { expiresAt: now + ttlMs, value });
    if (now - this.lastSweep > 60_000) {
      this.lastSweep = now;
      for (const [stale, entry] of this.entries) if (entry.expiresAt <= now) this.entries.delete(stale);
    }
    const max = Math.max(1, Math.floor(this.maxEntries()));
    while (this.entries.size > max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  /** Drop `key`, but only while it still holds `value` (a failed promise, say). */
  deleteIf(key: string, value: V): void {
    if (this.entries.get(key)?.value === value) this.entries.delete(key);
  }
}

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  const parsed = raw === undefined || raw.trim() === "" ? fallback : Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** CACHE_TTL_SECONDS (default 300) in milliseconds; 0 turns caching off. */
export function cacheTtlMs(): number {
  return Math.max(0, envNumber("CACHE_TTL_SECONDS", 300)) * 1_000;
}

/** CACHE_MAX_ENTRIES (default 500): Birdeye responses kept per server instance. */
export function responseCacheMax(): number {
  return Math.max(1, envNumber("CACHE_MAX_ENTRIES", 500));
}

/** Built results (token charts, tag sets, token contexts): a fifth of that, at least 20. */
export function resultCacheMax(): number {
  return Math.max(20, Math.ceil(responseCacheMax() / 5));
}
