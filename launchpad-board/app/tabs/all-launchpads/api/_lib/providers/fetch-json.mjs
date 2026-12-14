// Small JSON fetcher for the launchpads' own public coin lists (no keys). Retries network errors,
// 429 and 5xx a few times, then throws; each provider turns a throw into "unavailable".

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson(url, { timeout = 30_000, retries = 4 } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", accept: "application/json" }, signal: AbortSignal.timeout(timeout) });
      if (res.ok) return await res.json();
      last = new Error(`HTTP ${res.status}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (error) {
      last = error;
    }
    if (attempt < retries) await sleep(1500 * (attempt + 1));
  }
  throw new Error(`${new URL(url).host}: ${last?.message || "no answer"}`);
}

/** ISO date-time (with Z or an offset) → unix seconds. */
export const isoSeconds = (ts) => Math.floor(Date.parse(String(ts)) / 1000);
