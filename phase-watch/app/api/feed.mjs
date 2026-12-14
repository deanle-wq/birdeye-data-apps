import { guard } from "./_lib/guard.mjs";
// GET  /api/feed?chain=solana&min_mcap=100K&max_mcap=50M&min_liquidity=10K&hours=48
// POST /api/feed?…same parameters…  (the page's "Build feed" button and form)
// Trending tokens in the market-cap range, each tagged with its phase, plus every phase change in the window.
//
// A build is the expensive job of this app: both trending lists, then 30 days of candles and an hour of
// liquidity per token in range (about 185 Birdeye calls cold). So:
//   - GET serves a build from memory. Only the default preset's feed (PRESET_FEED_KEY) is built by a GET,
//     at most once per REFRESH_SECONDS per instance whoever asks; any other range answers the last build of
//     it (marked stale when old) or { build_required: true } without a Birdeye call.
//   - POST builds a range that has no fresh build, counted against the hourly heavy limit (guard heavy).
//   - Filters are kept to 2 significant figures (inputs.mjs bucketUsd) and the alert window is cut per
//     answer, so a filter changed by a dollar or another `hours` reuses the same build.
//   - One build per range at a time; the trending lists are capped at TRENDING_LIMIT (50) each.
import { fail, onlyGetOrPost, send } from "./_lib/http.mjs";
import { hasKey } from "./_lib/birdeye.mjs";
import { MAX_HOURS, PRESET_FEED_KEY, cacheKey, feedInputs } from "./_lib/inputs.mjs";
import { TRENDING_LIMIT, buildFeed } from "./_lib/watch.mjs";

// Phases move hourly, so one build per 5 minutes per input is plenty. Candles are cached per token,
// so a warm rebuild only reads new candles.
const REFRESH_SECONDS = Math.max(60, Number(process.env.PHASE_REFRESH_SECONDS) || 300);
const KEEP = 8; // input sets kept in memory
const cache = new Map();   // key -> { at, payload }
const pending = new Map(); // key -> Promise<payload>

function build(key, inputs) {
  if (!pending.has(key)) {
    // every phase change of the 30 days is kept; answer() cuts them to the hours asked for
    pending.set(key, buildFeed({ ...inputs, hours: MAX_HOURS })
      .then((payload) => {
        cache.delete(key);
        if (cache.size >= KEEP) cache.delete(cache.keys().next().value);
        cache.set(key, { at: Date.now(), payload });
        return payload;
      })
      .finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

/** One build, cut to the requested alert window (counted back from the build time, as before). */
function answer(payload, inputs, extra = {}) {
  const since = payload.meta.built_at - inputs.hours * 3600;
  return {
    ...payload,
    alerts: payload.alerts.filter((a) => a.t - 3600 >= since),
    inputs: { ...payload.inputs, hours: inputs.hours },
    meta: { ...payload.meta, refresh_seconds: REFRESH_SECONDS, ...extra },
  };
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGetOrPost(request, response)) return;
  let inputs;
  try {
    inputs = feedInputs(request.query);
  } catch (error) {
    return fail(response, error);
  }
  if (!hasKey()) return send(response, 503, { error: "BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables." });
  const key = cacheKey(inputs);
  const hit = cache.get(key);
  const fresh = hit && Date.now() - hit.at < REFRESH_SECONDS * 1000;
  const shared = `public, s-maxage=${REFRESH_SECONDS}, stale-while-revalidate=${REFRESH_SECONDS * 2}`;
  if (fresh) {
    response.setHeader("X-Data-Cache", "HIT");
    return send(response, 200, answer(hit.payload, inputs), request.method === "POST" ? "no-store" : shared);
  }
  const isJob = request.method === "POST";
  if (!isJob && key !== PRESET_FEED_KEY) {
    // a URL alone does not start a build: the last build of this range, or a prompt for the button
    if (hit) return send(response, 200, answer(hit.payload, inputs, { stale: true, rebuild: "POST" }));
    return send(response, 200, {
      view: "feed",
      build_required: true,
      inputs: { chain: inputs.chain, min_mcap: inputs.minMcap, max_mcap: inputs.maxMcap, min_liquidity: inputs.minLiquidity, hours: inputs.hours },
      limits: { trending_limit: TRENDING_LIMIT, heavy_per_hour: Number(process.env.HEAVY_LIMIT_PER_HOUR) || 6 },
      meta: { refresh_seconds: REFRESH_SECONDS },
    });
  }
  if (isJob && !pending.has(key) && !(await guard(request, response, { heavy: true }))) return;
  try {
    const payload = await build(key, inputs);
    response.setHeader("X-Data-Cache", "MISS");
    return send(response, 200, answer(payload, inputs), isJob ? "no-store" : shared);
  } catch (error) {
    console.error("phase feed failed:", error.message);
    if (hit) return send(response, 200, answer(hit.payload, inputs, { stale: true }));
    return fail(response, error);
  }
}
