import { guard } from "./_lib/guard.mjs";
// GET  /api/radar?preset=solana                          the preset's saved snapshot (no Birdeye call)
// GET  /api/radar?preset=solana&live=1                   the live build of the preset's range, if one was started
// GET  /api/radar?chain=solana&days=7                    the same for the last 7 complete UTC days, plus today so far
// GET  /api/radar?chain=solana&from=2026-11-20&to=2026-11-26
// POST /api/radar  {"preset":"solana"} | {"chain":"solana","days":7} | {"chain":"solana","from":"…","to":"…"}
//
// A URL alone never starts a live build. A GET answers with a build this server instance already
// has (its progress, carrying it forward, or its finished snapshot) and otherwise 409
// { status: "not_started" }. Only a POST, sent by the page's "Build live" button, starts one, and then:
//   - it counts against the visitor's hourly limit for large jobs (guard heavy, HEAVY_LIMIT_PER_HOUR),
//   - at most MAX_ACTIVE builds run at a time on one instance,
//   - every build stops at RADAR_MAX_CALLS Birdeye calls (default 8,000), whatever the request says,
//   - the range is at most 30 days (Birdeye's meme list window, _lib/inputs.mjs).
//
// A live build reads thousands of meme-list pages and candles, more than one serverless call can
// hold, so each request carries the build forward for up to RADAR_STEP_SECONDS and answers
// 202 { status: "building", progress } until it is done, then 200 { status: "ready", snapshot }.
// The page polls while its tab is visible. Builds live in this instance's memory: on a serverless
// host a build is lost when the instance goes cold or another instance answers, and the page says so.
// A finished build is kept (up to MAX_BUILDS per instance); after RADAR_REFRESH_SECONDS a POST builds it again.
import { birdeye, capped, hasKey } from "./_lib/birdeye.mjs";
import { bodyOf, fail, onlyGetOrPost, send } from "./_lib/http.mjs";
import { KNOWN_CHAINS, MEME_LIST_DAYS, fromRequest, profileForPage, readSnapshot, supportedChains, ymd } from "./_lib/inputs.mjs";
import { createBuild } from "./_lib/radar.mjs";

const STEP_SECONDS = Math.min(50, Math.max(5, Number(process.env.RADAR_STEP_SECONDS) || 35));
const REFRESH_SECONDS = Math.max(300, Number(process.env.RADAR_REFRESH_SECONDS) || 900);
const MAX_BUILDS = 6; // builds kept per instance, finished or not
const MAX_ACTIVE = 2; // builds running at the same time per instance
const IDLE_MS = 120_000; // a build nobody polled for 2 minutes no longer counts as running
const builds = new Map(); // config key → { build, running, at, lastStep, readyAt }

/** Read at call time, so an owner's setting (or a test) applies without a restart of the module. */
export function limits() {
  return {
    maxDays: MEME_LIST_DAYS,
    maxCalls: Math.max(100, Math.round(Number(process.env.RADAR_MAX_CALLS) || 8000)),
    maxActive: MAX_ACTIVE,
    buildsPerHour: Number(process.env.HEAVY_LIMIT_PER_HOUR) || 6, // guard.mjs's heavy limit, shown on the page
  };
}

function chainsList() {
  const supported = new Set(supportedChains());
  return Object.entries(KNOWN_CHAINS).map(([id, label]) => ({ id, label, supported: supported.has(id) }));
}

function inputOf(cfg) {
  if (cfg.mode === "saved") return { mode: "saved", preset: cfg.presetId, chain: cfg.chain, ...cfg.preset.inputs };
  return { mode: "live", preset: cfg.presetId, chain: cfg.chain, from: ymd(cfg.from), to: ymd(cfg.to) };
}

/** A POST body says what to build; it always asks for a live build. */
function startQuery(body) {
  const query = {};
  for (const k of ["preset", "chain", "days", "from", "to"]) if (body[k]) query[k] = body[k].slice(0, 40);
  if (!query.preset && !query.chain) return null;
  return { ...query, live: "1" };
}

const isFresh = (slot) => Date.now() - slot.at < REFRESH_SECONDS * 1000;

function activeBuilds() {
  const now = Date.now();
  let n = 0;
  for (const slot of builds.values()) if (!slot.build.job.payload && (slot.running || now - slot.lastStep < IDLE_MS)) n += 1;
  return n;
}

function newSlot(cfg) {
  for (const [key, slot] of builds) {
    if (builds.size < MAX_BUILDS) break;
    if (!slot.running) builds.delete(key); // oldest idle build first
  }
  const slot = {
    build: createBuild(cfg, capped(birdeye(), limits().maxCalls), { ohlcvMaxTokens: process.env.RADAR_OHLCV_MAX_TOKENS }),
    running: null,
    at: Date.now(),
    lastStep: Date.now(),
  };
  builds.set(cfg.key, slot);
  return slot;
}

async function advance(slot) {
  slot.lastStep = Date.now();
  if (!slot.running && !slot.build.job.payload) {
    slot.running = slot.build.step(STEP_SECONDS * 1000).finally(() => { slot.running = null; });
  }
  if (slot.running) await slot.running;
  slot.lastStep = Date.now();
  if (slot.build.job.payload && !slot.readyAt) { slot.readyAt = Date.now(); slot.at = slot.readyAt; }
  return slot.build.status();
}

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGetOrPost(request, response)) return;
  const starting = request.method === "POST";
  const chains = chainsList();
  const caps = limits();
  let cfg;
  try {
    const query = starting ? startQuery(bodyOf(request)) : request.query || {};
    if (!query) return send(response, 400, { error: "Say what to build: a preset, or a chain with days or from/to.", chains, limits: caps });
    cfg = fromRequest(query);
  } catch (error) {
    return send(response, error.status || 400, { error: error.message, chains, limits: caps });
  }
  const input = inputOf(cfg);
  const profile = profileForPage(cfg.profile);
  const base = { input, profile, chains, limits: caps };
  if (cfg.mode === "saved") {
    const snapshot = readSnapshot(cfg.preset);
    return send(response, 200, { status: "ready", mode: "saved", note: cfg.preset.snapshot_note || null, refreshDays: cfg.preset.refresh_days || null, ...base, snapshot }, "public, s-maxage=3600");
  }
  if (!hasKey()) return send(response, 503, { error: "BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables.", ...base });
  try {
    let slot = builds.get(cfg.key);
    if (!starting && !slot) {
      return send(response, 409, {
        status: "not_started", mode: "live", ...base,
        error: `This range has not been built on this server. A link does not start a live build: press Build live (up to ${caps.buildsPerHour} builds an hour per visitor).`,
      });
    }
    if (starting && (!slot || (slot.build.job.payload && !isFresh(slot)))) {
      // a new build: the server's running-build cap, then the visitor's hourly limit for large jobs
      if (activeBuilds() >= MAX_ACTIVE) {
        return send(response, 429, { error: `${MAX_ACTIVE} live builds are already running on this server. Wait for one to finish, or open the saved preset.`, ...base });
      }
      if (!(await guard(request, response, { heavy: true }))) return;
      slot = newSlot(cfg);
    }
    const status = await advance(slot);
    if (status.status === "error") {
      builds.delete(cfg.key);
      const error = status.error;
      if (!error.status) { error.status = 502; error.message = `The live build stopped: ${error.message}`; }
      throw error;
    }
    if (status.status === "ready") {
      const cache = !starting && isFresh(slot) ? `public, s-maxage=${REFRESH_SECONDS}, stale-while-revalidate=${REFRESH_SECONDS}` : "no-store";
      return send(response, 200, { status: "ready", mode: "live", ...base, snapshot: status.payload }, cache);
    }
    return send(response, 202, { status: "building", mode: "live", ...base, progress: { ...status.progress, maxCalls: caps.maxCalls } });
  } catch (error) {
    console.error("launchpad radar build failed:", error.message);
    return fail(response, error);
  }
}
