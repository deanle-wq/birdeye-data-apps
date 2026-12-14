import { guard } from "./_lib/guard.mjs";
// One serverless function for every view, so one census (kept in this function's memory) serves the
// snapshot, the leaderboard and the moves table. Vercel ran them as three functions before, each with
// its own memory, so each could read its own census.
//
// GET  /api/pair?view=snapshot&preset=ttwo-gta6
//      The page payload. A preset may build on a GET (its quote token is fixed by the owner).
// GET  /api/pair?view=leaderboard&<input>&cat=all|<theme id>|other&sort=volume|new|liquidity&q=&family=&offset=0&limit=100
//      Any page of the full coin list, from the same build. Rows on the page get market cap, holders and 24h change.
// GET  /api/pair?view=moves&<input>
//      For inputs with baselines: the most traded coins' USD moves since each baseline, split by base asset.
// GET  /api/pair?view=saved&preset=ttwo-gta6
//      The preset's saved snapshot, for when live data fails. No Birdeye call. The plain file is not served.
// POST /api/pair?view=snapshot   body {"quote":"<address>","themes":"Frogs=pepe|frog",…}
//      Starts the census of a new quote token (the page's Watch button). Limited per visitor (guard heavy:
//      HEAVY_LIMIT_PER_HOUR, default 6 an hour) and capped at MAX_CENSUS_PAGES market pages.
// A GET for a quote token this instance holds no census of (and that no preset uses) answers 409
// needs_start: a URL alone never starts a census.
import { readFileSync } from "node:fs";
import {
  current, leaderboardPage, withEnrichment, enrichRows, enrichContext, hasCensus, SORTS, categoryIds, REFRESH_SECONDS, RESPOND_MS,
} from "./_lib/pairwatch.mjs";
import { buildMoves, TOP } from "./_lib/moves.mjs";
import { fromRequest, presetIds, readPreset, InputError } from "./_lib/inputs.mjs";
import { birdeyeClient, hasKey, refusingSince } from "./_lib/birdeye.mjs";
import { send, fail } from "./_lib/http.mjs";

const VIEWS = ["snapshot", "leaderboard", "moves"];
const NO_KEY = "BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.";
const movesCache = new Map(); // cfg.key -> { at, built_at, body }

// quote tokens a preset uses: their census may start on a GET, like the preset itself
let presetQuotes = null;
function isPresetQuote(cfg) {
  presetQuotes ||= new Set(presetIds().map((id) => {
    const { inputs } = readPreset(id);
    return `${inputs.chain || "solana"}:${inputs.quote}`;
  }));
  return presetQuotes.has(cfg.registryKey);
}

async function snapshotView(request, response, cfg) {
  const result = await current(cfg, { waitMs: RESPOND_MS });
  const payload = result.payload;
  response.setHeader("X-Data-Cache", result.hit ? "HIT" : "MISS");
  response.setHeader("X-Data-Age", String(Math.floor((Date.now() - result.at) / 1000)));
  // a census still being read (or a build still running) must not be held by the CDN
  const refused = refusingSince();
  const settled = payload.meta.census.complete && !result.building && !refused && request.method !== "POST";
  const cache = settled ? `public, s-maxage=${REFRESH_SECONDS}, stale-while-revalidate=${REFRESH_SECONDS}` : "no-store";
  // the build is shared by every input with the same rules, so the page wording is the request's own
  return send(response, 200, {
    ...payload,
    config: { ...payload.config, copy: cfg.copy },
    meta: { ...payload.meta, mode: "live", building: Boolean(result.building), stale: Boolean(result.stale), stale_reason: result.error || null, birdeye_refusing_since: refused },
  }, cache);
}

async function leaderboardView(response, cfg, query) {
  await current(cfg, { allowStale: true, waitMs: RESPOND_MS });
  const page = leaderboardPage(cfg, {
    cat: query.cat || "all",
    sort: query.sort || "volume",
    q: String(query.q || "").slice(0, 64),
    family: String(query.family || "").slice(0, 64),
    offset: Number(query.offset) || 0,
    limit: Number(query.limit) || 100,
  });
  // every row on the page, paired with the quote token or found by search on any chain
  await enrichRows(enrichContext(), page.rows, REFRESH_SECONDS).catch(() => null);
  return send(response, 200, { ...page, rows: withEnrichment(page.rows) }, `public, s-maxage=${REFRESH_SECONDS}, stale-while-revalidate=${REFRESH_SECONDS}`);
}

async function movesView(response, cfg) {
  if (!cfg.baselines.length) return send(response, 200, { baselines: [], quote: null, rows: [], built_at: null });
  const { payload } = await current(cfg, { allowStale: true, waitMs: RESPOND_MS });
  // a baseline price is kept for the life of the instance, so it waits for the quote token's own figures
  // (price and Scaled UI multiplier) instead of guessing them
  if (!payload.quote) return send(response, 503, { error: "The census is still starting; the moves table follows once the quote token is read." });
  const hit = movesCache.get(cfg.key);
  if (hit && hit.built_at === payload.meta.built_at && Date.now() - hit.at < REFRESH_SECONDS * 1000) return send(response, 200, hit.body);
  const coins = leaderboardPage(cfg, { sort: "volume", limit: 200 }).rows.filter((r) => r.pair === "quote" && r.volume_24h > 0).slice(0, TOP);
  const ctx = birdeyeClient();
  await enrichRows(ctx, coins, REFRESH_SECONDS);
  const body = { ...(await buildMoves({ ctx, cfg, quote: payload.quote, coins: withEnrichment(coins) })), built_at: payload.meta.built_at, birdeye_calls: ctx.calls, errors: ctx.errors.slice(0, 5) };
  movesCache.set(cfg.key, { at: Date.now(), built_at: payload.meta.built_at, body });
  while (movesCache.size > 8) movesCache.delete(movesCache.keys().next().value);
  return send(response, 200, body, `public, s-maxage=${REFRESH_SECONDS}, stale-while-revalidate=${REFRESH_SECONDS}`);
}

// Read from the function's own files (vercel.json includes presets/**) and only for a known preset.
function savedView(response, id) {
  if (presetIds().includes(id)) {
    try {
      const saved = JSON.parse(readFileSync(new URL(`../presets/snapshots/${id}.json`, import.meta.url), "utf8"));
      return send(response, 200, saved, "public, s-maxage=3600, stale-while-revalidate=3600");
    } catch { /* this preset has no saved snapshot */ }
  }
  return send(response, 404, { error: "No saved snapshot for that preset." });
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  const method = request.method || "GET";
  if (!["GET", "POST"].includes(method)) {
    response.setHeader("Allow", "GET, POST");
    return send(response, 405, { error: "Method not allowed" });
  }
  const body = method === "POST" && request.body && typeof request.body === "object" ? request.body : {};
  const query = { ...(request.query || {}), ...body };
  const view = String(query.view || "snapshot");
  if (view === "saved" && method === "GET") return savedView(response, String(query.preset || ""));
  let cfg;
  try {
    if (!VIEWS.includes(view)) throw new InputError(`view must be one of ${VIEWS.join(", ")}.`);
    if (method === "POST" && view !== "snapshot") {
      response.setHeader("Allow", "GET");
      return send(response, 405, { error: "Only view=snapshot takes a POST (it starts a census)." });
    }
    cfg = fromRequest(query);
    if (view === "leaderboard") {
      const sort = query.sort || "volume";
      const cat = query.cat || "all";
      if (!SORTS.includes(sort)) throw new InputError(`sort must be one of ${SORTS.join(", ")}.`);
      if (!categoryIds(cfg).includes(cat)) throw new InputError(`cat must be one of ${categoryIds(cfg).join(", ")}.`);
    }
  } catch (error) {
    return fail(response, error);
  }
  // a new quote token's census is the expensive job: only a POST starts it, once per visitor's limit
  if (!hasCensus(cfg) && !isPresetQuote(cfg)) {
    if (method !== "POST") {
      return send(response, 409, {
        needs_start: true,
        error: "This quote token's census is not running on the server. Press Watch to start it. A census lives in the server's memory, so it also stops when an idle server instance is shut down.",
      });
    }
    if (!(await guard(request, response, { heavy: true }))) return;
  }
  if (!hasKey()) return send(response, 503, { error: NO_KEY });
  try {
    if (view === "leaderboard") return await leaderboardView(response, cfg, query);
    if (view === "moves") return await movesView(response, cfg);
    return await snapshotView(request, response, cfg);
  } catch (error) {
    console.error(`pair-watch ${view} failed:`, error.message);
    return fail(response, error);
  }
}
