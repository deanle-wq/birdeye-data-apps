import { guard } from "./_lib/guard.mjs";
// GET  /api/snapshot?preset=safu
//      A preset (saved census, live market numbers). Cheap: a page load or a link may do this.
// POST /api/snapshot   body {"keywords":"a,b","start":"2026-12-01T23:00:00Z","baseline_days":2,"chains":"solana,bsc"}
//      Starts the census for a custom input (the page's Count button). Limited per visitor
//      (guard heavy: HEAVY_LIMIT_PER_HOUR, default 6 an hour) and capped at CUSTOM_MAX_CALLS Birdeye calls.
// GET  /api/snapshot?keywords=a,b&start=…&baseline_days=2&chains=solana,bsc&title=…&event=…
//      Continues a custom census this server instance already holds; a URL alone never starts one
//      (409 with needs_start when the instance has none, for example after a cold start).
import { buildSnapshot, hasRegistry, callsSpent, resetCalls } from "./_lib/narrative.mjs";
import { fromRequest } from "./_lib/inputs.mjs";

// One rebuild per window per config per warm instance; the CDN holds the same window in front of it.
const REFRESH_SECONDS = Math.max(60, Number(process.env.NARRATIVE_REFRESH_SECONDS) || 120);
const builds = new Map(); // config key → { cached, pending }
const MAX_BUILDS = 24; // build slots kept per instance (the engine keeps 12 registries)
// A new input's first census walks its window in this many time slices at once (one shared pacer).
const LIVE_SLICES = 8;
// Census time per build; market refresh and candles follow, well inside vercel.json's 300 s maxDuration.
const SCAN_BUDGET_MS = 20_000;
// BNB Chain rows re-priced per live build (the engine's own cap is 300); keeps a busy build under ~45 s.
const LIVE_BSC_REFRESH_ROWS = 150;
// Hard cap on one custom census: Birdeye calls in this instance, counting its first walk and every
// refresh after it. The largest window (7 days + 2-day baseline, ~4,000 Solana and ~1,000 BNB Chain meme-list pages) fits with room
// for about an hour of refreshes. Server setting only; nothing in the request can raise it.
export const CUSTOM_MAX_CALLS = Math.max(500, Number(process.env.NARRATIVE_CUSTOM_MAX_CALLS) || 8000);

const isCustom = (cfg) => cfg.id === "custom";

async function current(cfg) {
  let slot = builds.get(cfg.key);
  if (!slot) {
    slot = {};
    if (builds.size >= MAX_BUILDS) builds.delete(builds.keys().next().value);
    builds.set(cfg.key, slot);
  }
  const fresh = slot.cached && Date.now() - slot.cached.at < REFRESH_SECONDS * 1000 && slot.cached.payload.meta.caught_up;
  if (fresh) return { ...slot.cached, hit: true };
  if (!slot.pending) {
    slot.pending = buildSnapshot({
      cfg, key: process.env.BIRDEYE_API_KEY, refreshSeconds: REFRESH_SECONDS, slices: LIVE_SLICES,
      scanBudgetMs: SCAN_BUDGET_MS, bscRefreshRows: LIVE_BSC_REFRESH_ROWS, maxCalls: isCustom(cfg) ? CUSTOM_MAX_CALLS : Infinity,
    })
      .then((payload) => { slot.cached = { at: Date.now(), payload }; return slot.cached; })
      .finally(() => { slot.pending = null; });
  }
  return { ...(await slot.pending), hit: false };
}

// The build is shared by every request for the same census, so the page wording (title, event) is the
// request's own, never the first visitor's.
const ownCopy = (payload, cfg, extra = {}) => ({ ...payload, config: { ...payload.config, copy: cfg.copy }, meta: { ...payload.meta, mode: "live", ...extra } });

export default async function handler(req, res) {
  if (!(await guard(req, res))) return;
  const method = req.method || "GET";
  if (!["GET", "POST"].includes(method)) {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const body = method === "POST" && req.body && typeof req.body === "object" ? req.body : {};
  let cfg;
  try {
    cfg = fromRequest({ ...(req.query || {}), ...body });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(error.status || 400).json({ error: error.message });
  }
  if (isCustom(cfg)) {
    const running = hasRegistry(cfg);
    if (method === "GET" && !running) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(409).json({
        needs_start: true,
        error: "This count is not running on the server. Press Count to start it. A count lives in the server's memory, so it also stops when an idle server instance is shut down.",
      });
    }
    // starting a census (or giving a capped one a new budget) is the expensive job
    const starting = method === "POST" && (!running || callsSpent(cfg) >= CUSTOM_MAX_CALLS);
    if (starting && !(await guard(req, res, { heavy: true }))) return;
    if (starting && running) resetCalls(cfg);
  }
  if (!process.env.BIRDEYE_API_KEY) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(503).json({ error: "BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables." });
  }
  try {
    const result = await current(cfg);
    const done = result.payload.meta.caught_up;
    // a census still catching up must not be held by the CDN
    res.setHeader("Cache-Control", done && method === "GET" ? `public, s-maxage=${REFRESH_SECONDS}, stale-while-revalidate=${REFRESH_SECONDS * 2}` : "no-store");
    res.setHeader("X-Data-Cache", result.hit ? "HIT" : "MISS");
    return res.status(200).json(ownCopy(result.payload, cfg));
  } catch (error) {
    console.error("narrative snapshot failed:", error.message);
    const cached = builds.get(cfg.key)?.cached;
    if (cached?.payload) return res.status(200).json(ownCopy(cached.payload, cfg, { stale: true }));
    res.setHeader("Cache-Control", "no-store");
    return res.status(error.status || 502).json({ error: error.status ? error.message : "Live data is temporarily unavailable." });
  }
}
