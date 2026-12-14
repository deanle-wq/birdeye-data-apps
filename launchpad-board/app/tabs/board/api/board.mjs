import { guard } from "./_lib/guard.mjs";
// GET  /api/board?list=<kind>&chain=<chain>&<source field>…   a preset's config, or a cached board
// POST /api/board  {"list":…, "chain":…, <source field>…}      a config of your own (the page's Open button)
// → one launchpad's board: every token its config finds, with leaderboard fields and sector totals.
// The config fields are validated in _lib/inputs.mjs; presets/<id>.json hold ready-made configs.
//
// A URL alone never starts a scan of your own: a GET builds a preset's config (one shared build per
// config per minute per instance) and otherwise answers from the cache, or 409 { status: "not_started" }.
// A POST builds any config; a build that is not a preset's counts against the visitor's hourly limit
// for large jobs (guard heavy). Inputs cap each scan (10 list pages, 300 tokens, 100 addresses) and
// every build stops at MAX_CALLS Birdeye calls, whatever the request says.
import { readFileSync } from "node:fs";
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { buildBoard } from "./_lib/board.mjs";
import { bodyOf, fail, onlyGetOrPost, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import * as otc from "./_lib/providers/otc.mjs";
import * as argus from "./_lib/providers/argus.mjs";

const CACHE_MS = 60_000; // one shared build per config per minute (the source rebuilt on demand)
const MAX_CALLS = 60; // the largest preset needs about 15; a 300-token public list about 45
const cache = new Map(); // config key -> {at, body}
const inFlight = new Map(); // config key -> Promise

export const limits = () => ({
  maxCalls: MAX_CALLS,
  pages: inputs.LIMITS.pages[1],
  maxTokens: inputs.LIMITS.max_tokens[1],
  addresses: inputs.LIMITS.addresses,
  buildsPerHour: Number(process.env.HEAVY_LIMIT_PER_HOUR) || 6, // guard.mjs's heavy limit, shown on the page
});

let presetKeys = null;
/** Config keys of the presets: these build on a GET, like the page's own default. */
function isPreset(key) {
  if (!presetKeys) {
    const dir = new URL("../presets/", import.meta.url);
    const { presets } = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
    presetKeys = new Set(presets.map((id) => inputs.key(inputs.config(JSON.parse(readFileSync(new URL(`${id}.json`, dir), "utf8")).inputs))));
  }
  return presetKeys.has(key);
}

/** The Birdeye client for one build, stopped after MAX_CALLS requests. */
function cappedBirdeye() {
  let n = 0;
  return (path, params, chain) => {
    n += 1;
    if (n > MAX_CALLS) return Promise.reject(new BirdeyeError(`The board stopped at its cap of ${MAX_CALLS} Birdeye calls. Lower max_tokens or pages.`, 422));
    return birdeye(path, params, chain);
  };
}

async function build(config, k) {
  const board = await buildBoard(config, cappedBirdeye(), { otc, argus });
  if (!board.tokens.length) {
    const err = new Error("The config found no tokens with Birdeye market data. Check the platform id, prefixes or addresses, and the chain.");
    err.status = 404;
    throw err;
  }
  const built = { config, ...board, captured_at: new Date().toISOString(), source: `Birdeye Data · x-chain: ${config.chain}` };
  cache.set(k, { at: Date.now(), body: built });
  if (cache.size > 30) cache.delete(cache.keys().next().value);
  return built;
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGetOrPost(request, response)) return;
  const starting = request.method === "POST";
  const caps = limits();
  try {
    const config = inputs.config(starting ? bodyOf(request) : request.query);
    const k = inputs.key(config);
    const preset = isPreset(k);
    const hit = cache.get(k);
    let body;
    if (hit && Date.now() - hit.at < CACHE_MS) {
      body = hit.body;
    } else if (inFlight.has(k)) {
      body = await inFlight.get(k);
    } else {
      if (!preset && !starting) {
        return send(response, 409, { status: "not_started", limits: caps, error: "This config of your own is built when you press Open: a link does not start a scan." });
      }
      if (!preset && !(await guard(request, response, { heavy: true }))) return;
      inFlight.set(k, build(config, k).finally(() => inFlight.delete(k)));
      body = await inFlight.get(k);
    }
    return send(response, 200, { ...body, limits: caps }, starting ? "no-store" : "public, s-maxage=60, stale-while-revalidate=60");
  } catch (error) {
    return fail(response, error);
  }
}
