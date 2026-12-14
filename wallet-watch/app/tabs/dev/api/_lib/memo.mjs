// Answers kept in this server instance's memory for a short time, keyed by the normalized inputs.
// A GET (a link, a page load, the same request with extra or ?refresh=1 parameters) is served from here
// instead of calling Birdeye again; a POST (the page's Load or Refresh button) runs fresh and replaces the entry.
// Two identical requests in flight share one run.
const store = new Map();
const running = new Map();
const MAX_ENTRIES = 100;

/** The saved answer for `key`, or null. */
export function saved(key) {
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.until <= Date.now()) {
    store.delete(key);
    return null;
  }
  return hit.value;
}

/** Runs job() (once per key at a time) and keeps its answer for ttlSeconds; unless fresh, a saved answer is returned instead. */
export async function remember(key, ttlSeconds, job, { fresh = false } = {}) {
  if (!fresh) {
    const hit = saved(key);
    if (hit) return hit;
  }
  if (running.has(key)) return running.get(key);
  const pending = (async () => {
    const value = await job();
    if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value);
    store.set(key, { value, until: Date.now() + ttlSeconds * 1000 });
    return value;
  })();
  running.set(key, pending);
  try {
    return await pending;
  } finally {
    running.delete(key);
  }
}

/** Empties the store (tests). */
export function forget() {
  store.clear();
  running.clear();
}
