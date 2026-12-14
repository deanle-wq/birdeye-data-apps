import { guard } from "./_lib/guard.mjs";
// GET  /api/tag?tokens=<address>,<address>&chain=solana&hours=48
// POST /api/tag?…same parameters…  (the page's "Tag tokens" form)
// Each token's current phase, its hourly history and its phase changes in the window, from
// tagToken() in the phase-tags library (four Birdeye reads per token), with its symbol, name and logo (one
// metadata read for all tokens of a request).
// Caps: at most MAX_TOKENS (10) per request; each token's tag is kept in memory for REFRESH_SECONDS and
// shared by concurrent requests. A GET tags at most TAG_FRESH_PER_GET (3) tokens that are not in memory
// (the preset's size) and otherwise answers { build_required: true } without a Birdeye call; a POST with
// more than that counts against the hourly heavy limit (guard heavy).
import { loadStats, tagToken } from "../lib/phase-tags/js/live.mjs";
import { birdeye } from "../lib/phase-tags/js/birdeye.mjs";
import { fail, onlyGetOrPost, send } from "./_lib/http.mjs";
import { hasKey } from "./_lib/birdeye.mjs";
import { MAX_TOKENS, TAG_FRESH_PER_GET, tagInputs } from "./_lib/inputs.mjs";
import { CODES, PHASES, byNewest, tokenCard } from "./_lib/watch.mjs";

const REFRESH_SECONDS = Math.max(60, Number(process.env.PHASE_REFRESH_SECONDS) || 300);
const CONCURRENCY = 3; // tokens tagged at once (each makes four calls in a row)
const KEEP = 200;      // tagged tokens kept in memory
const cache = new Map();   // chain:address -> { at, tag }
const pending = new Map(); // chain:address -> Promise<tag>

const isCached = (address, chain) => {
  const hit = cache.get(`${chain}:${address}`);
  return Boolean(hit && Date.now() - hit.at < REFRESH_SECONDS * 1000) || pending.has(`${chain}:${address}`);
};

async function tagCached(address, chain) {
  const key = `${chain}:${address}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < REFRESH_SECONDS * 1000) return hit.tag;
  if (!pending.has(key)) {
    pending.set(key, tagToken(address, { chain })
      .then((tag) => {
        cache.delete(key);
        if (cache.size >= KEEP) cache.delete(cache.keys().next().value);
        cache.set(key, { at: Date.now(), tag });
        return tag;
      })
      .finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

const identities = new Map(); // chain:address -> { symbol, name, logo }: does not change, kept for the instance's life
/** Symbol, name and logo per address. Cosmetic: a failed read leaves the short address on the page. */
async function identify(addresses, chain) {
  const missing = addresses.filter((a) => !identities.has(`${chain}:${a}`));
  if (missing.length) {
    const data = await birdeye("/defi/v3/token/meta-data/multiple", { list_address: missing.join(",") }, { chain }).catch(() => null);
    for (const a of missing) {
      const m = data?.[a] || data?.[a.toLowerCase()] || Object.values(data || {}).find((x) => x?.address?.toLowerCase() === a.toLowerCase());
      if (!m) continue;
      if (identities.size >= KEEP) identities.delete(identities.keys().next().value);
      identities.set(`${chain}:${a}`, { symbol: m.symbol || null, name: m.name || null, logo: m.logo_uri || null });
    }
  }
  return (address) => identities.get(`${chain}:${address}`) || {};
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGetOrPost(request, response)) return;
  let inputs;
  try {
    inputs = tagInputs(request.query);
  } catch (error) {
    return fail(response, error);
  }
  if (!hasKey()) return send(response, 503, { error: "BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables." });
  const uncached = inputs.tokens.filter((address) => !isCached(address, inputs.chain)).length;
  if (uncached > TAG_FRESH_PER_GET) {
    if (request.method !== "POST") {
      // a URL alone does not start a large run: the page shows a button that sends it by POST
      return send(response, 200, {
        view: "tag", build_required: true, uncached,
        inputs: { chain: inputs.chain, tokens: inputs.tokens, hours: inputs.hours },
        limits: { max_tokens: MAX_TOKENS, fresh_per_get: TAG_FRESH_PER_GET, heavy_per_hour: Number(process.env.HEAVY_LIMIT_PER_HOUR) || 6 },
        meta: { refresh_seconds: REFRESH_SECONDS },
      });
    }
    if (!(await guard(request, response, { heavy: true }))) return;
  }
  const t0 = Date.now();
  const now = Math.floor(Date.now() / 1000);
  const identityP = identify(inputs.tokens, inputs.chain);
  const results = await mapLimit(inputs.tokens, CONCURRENCY, async (address) => {
    try {
      const tag = await tagCached(address, inputs.chain);
      const identity = (await identityP)(address);
      // The card is cut at request time, so the alert window always counts back from now.
      return { ok: true, tag, ...tokenCard({ address, ...identity, created: tag.created }, tag.result, { from: tag.startTs, tested: tag.tested, now, hours: inputs.hours }) };
    } catch (error) {
      const status = Number(error.status) || 500;
      return { ok: false, address, status, error: status === 500 ? "Something went wrong while tagging this token." : error.message };
    }
  });
  const failed = results.filter((r) => !r.ok).map(({ address, status, error }) => ({ address, status, error }));
  if (failed.length === results.length) {
    // Nothing could be tagged: answer with the first error, plus every token's reason.
    return send(response, failed[0].status, { error: failed[0].error, failed });
  }
  const ok = results.filter((r) => r.ok);
  return send(response, 200, {
    view: "tag",
    tokens: ok.map((r) => ({ ...r.card, createdKnown: r.tag.createdKnown, candles: r.tag.candles })),
    alerts: ok.flatMap((r) => r.alerts).sort(byNewest),
    failed,
    phases: PHASES, codes: CODES, stats: loadStats(),
    inputs: { chain: inputs.chain, tokens: inputs.tokens, hours: inputs.hours },
    limits: { max_tokens: MAX_TOKENS, fresh_per_get: TAG_FRESH_PER_GET },
    meta: { built_at: now, build_ms: Date.now() - t0, refresh_seconds: REFRESH_SECONDS },
  }, request.method === "POST" ? "no-store" : "public, s-maxage=60, stale-while-revalidate=240");
}
