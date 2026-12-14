// Short per-instance cache of live answers, keyed by the validated inputs. A read still in flight is shared,
// so identical requests arriving together make one set of upstream calls. Failed reads are not kept.
const store = new Map();
const MAX_ENTRIES = 200;
const PENDING_MS = 120_000; // a read in flight counts as fresh this long (upstream calls time out well before)

function prune(now) {
  for (const [key, entry] of store) if (entry.until <= now) store.delete(key);
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value);
}

/** The cached (or in-flight) value for `key` while fresh, else undefined. */
export function peek(key) {
  const entry = store.get(key);
  return entry && entry.until > Date.now() ? entry.value : undefined;
}

/**
 * The cached value for `key` while fresh; otherwise runs `read()` and keeps its result for `ttl` ms
 * (a number, or a function of the result). `fresh: true` always runs `read()` and replaces the entry.
 */
export function cached(key, ttl, read, { fresh = false } = {}) {
  const now = Date.now();
  const hit = store.get(key);
  if (!fresh && hit && hit.until > now) return hit.value;
  const value = Promise.resolve().then(read);
  const entry = { until: now + PENDING_MS, value };
  store.set(key, entry);
  value.then(
    (result) => { if (store.get(key) === entry) entry.until = Date.now() + (typeof ttl === "function" ? ttl(result) : ttl); },
    () => { if (store.get(key) === entry) store.delete(key); },
  );
  if (store.size > MAX_ENTRIES) prune(now);
  return value;
}

/** Empties the cache (tests). */
export function clear() {
  store.clear();
}
