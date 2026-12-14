// Deploy timeline of the stock tokens on a chain, from an earlier Birdeye Data tool:
// membership from Robinhood's asset registry, deploy time from Birdeye /defi/token_creation_info
// (one call per token, cached; token_overview.createdAt is not a deploy date), bucketed by UTC day with
// every calendar day filled so a flat stretch reads as a flat stretch.
import SEED from "./creation_seed.mjs";

// Lookups are a job: a page load (GET) dates only the input token (at most 1 call); dating the rest of
// the registry needs a POST from the page's button, at most LOOKUPS_PER_JOB calls each.
export const LOOKUPS_PER_GET = 1;
export const LOOKUPS_PER_JOB = 30;
const created = new Map(Object.entries(SEED)); // lower-case address → unix seconds (null = Birdeye had none)

export const known = (address) => created.get(String(address).toLowerCase());

/** Addresses (lower case, deduplicated) with no creation time yet. */
export const missing = (addresses) => [...new Set(addresses.map((a) => String(a).toLowerCase()))].filter((a) => !created.has(a));

/** Resolve missing creation times, at most `budget`, `lookup(address)` → unix|null. Returns the count tried. */
export async function resolve(addresses, lookup, budget = LOOKUPS_PER_JOB, concurrency = 3) {
  const pending = missing(addresses).slice(0, budget);
  let next = 0;
  async function worker() {
    while (next < pending.length) {
      const address = pending[next++];
      try {
        created.set(address, (await lookup(address)) ?? null);
      } catch (error) {
        if (error.status === 503) throw error; // no key: stop, keep the seeded dates
        // rate limit or one bad token: leave it undated, try again on a later request
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
  return pending.length;
}

const day = (unix) => new Date(unix * 1000).toISOString().slice(0, 10);

/** Daily new and cumulative counts over every day from the first deploy to the last. */
export function series(tokens) {
  const dated = tokens.filter((t) => t.deployed_unix).sort((a, b) => a.deployed_unix - b.deployed_unix);
  if (!dated.length) return { rows: [], first: null, last: null, peak: null };
  const perDay = new Map();
  for (const t of dated) perDay.set(day(t.deployed_unix), (perDay.get(day(t.deployed_unix)) || 0) + 1);
  const rows = [];
  let running = 0;
  const end = Date.parse(`${day(dated.at(-1).deployed_unix)}T00:00:00Z`);
  for (let d = Date.parse(`${day(dated[0].deployed_unix)}T00:00:00Z`); d <= end; d += 86400_000) {
    const key = new Date(d).toISOString().slice(0, 10);
    const add = perDay.get(key) || 0;
    running += add;
    rows.push([key, add, running]);
  }
  const peak = rows.reduce((m, r) => (r[1] > m[1] ? r : m));
  return { rows, first: rows[0][0], last: rows.at(-1)[0], peak: { date: peak[0], new_tokens: peak[1] } };
}
