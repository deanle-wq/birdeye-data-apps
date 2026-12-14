// Launchpad Radar engine: a port of fetch_radar.py (which reuses the Solana Launchpad League engine)
// that runs as a resumable build, so a serverless route can carry a new input through in steps.
//
// For one chain and one range of complete UTC days it measures, per launchpad:
//   - launches per day (busy rails counted page by page, the others listed token by token),
//   - graduations per day (by graduation time),
//   - the last week of the range followed: graduated, still trading, breakouts,
//   - rolling 1h/24h/7d/30d volume of every launchpad token with real volume, with the League's
//     credibility rules, plus a daily volume series from 1D candles,
//   - the chain's daily trade count as a backdrop.
// Every launchpad name, rail and address comes from the chain profile (presets/chains/<chain>.json).
//
// A build is a list of stages; each stage is a queue of small tasks (one day of one rail, one page
// of a coin list, one token's candles). `step(budgetMs)` runs tasks until the budget is spent and
// keeps the rest for the next call. Closed UTC days, decoded pool configs, coin lists and candles
// are cached per server instance, as the original cached them on disk.

import { MemeList, memeFetcher, countWindow, enumerateBy, keep, keepId, num, infoTime } from "./memelist.mjs";
import { Lineup, decodeBatch, configOf, feeClaimer, farmClaimers } from "./attribution.mjs";
import { otcPage, PAGE_SIZE as OTC_PAGE_SIZE } from "./providers/otc.mjs";
import { saplingCoins } from "./providers/sapling.mjs";
import { hookedLaunches } from "./providers/hooked.mjs";

export const DAY = 86400;

// Methodology (unchanged from fetch_radar.py and the League's fetch_league.py / attribution.py).
// Credible volume: the League's week-42 measurement of 3,553 tokens (genuine meme tokens average
// $49-$106 per trade; wash and mispriced tokens show $100M+ on under 50 holders or $500K+ per holder).
export const DEFINITIONS = Object.freeze({
  volumeFloor30d: 50_000, // tokens below this 30-day volume are not read
  maxAvgTrade: 5_000,
  minHolders: 50,
  maxPerHolder: { "24h": 250_000, "7d": 250_000, "30d": 1_000_000 },
  ohlcvCoverage: 0.9, // daily volume series: tokens until 90% of a launchpad's 30d volume ...
  ohlcvMaxTokens: 1200, // ... or this many tokens, whichever comes first
  aliveMinTrades24h: 10,
  breakoutMinMcap: 100_000,
  breakoutMinLiquidity: 20_000,
  breakoutMaxMcapToLiquidity: 50,
  breakoutMinWallets24h: 100,
  breakoutMinTurnover7d: 0.25,
  farmMinTokens: 50,
  farmMinGradShare: 0.95,
});
const WINDOWS = ["24h", "7d", "30d"];
const CHAIN_DAYS = 90;
const COHORT_DAYS = 7;
const TOP_TOKENS = 25;
const RECENT_GRADS = 10;
const OHLCV = "/defi/v3/ohlcv";
const OHLCV_CU = 25;
const METRICS = "/market/v1/blockchain-metrics";
const METRICS_CU = 40;
const REGISTRY_TTL_MS = 6 * 3600 * 1000;
const ENDPOINTS = ["GET /defi/v3/token/meme/list", "GET /defi/v3/ohlcv", "GET /market/v1/blockchain-metrics", "POST /blockchain/v1/account/detail/multiple"];
// Logos hosted on a secondary data provider's CDN are not shown (the page falls back to a monogram).
const FOREIGN_LOGO = /gmgn\.ai/i;

// ---------- instance caches (the original's data/cache/) ----------
const closedCache = new Map(); // `${chain}|${tag}|${source}|${start}` → rows or count (closed days never change)
const configCache = new Map(); // chain → Map(pool config → decoded config | null)
const ohlcvCache = new Map(); // `${chain}|${address}|${start}|${end}` → daily series | null
const registryCache = new Map(); // `${chain}|${id}` → { at, coins }
let ohlcvDay = 0;

const configsFor = (chain) => {
  if (!configCache.has(chain)) configCache.set(chain, new Map());
  return configCache.get(chain);
};

/** Drop closed-day entries that fell out of every possible range (the meme list keeps about 30 days). */
function pruneCaches(today0) {
  for (const key of closedCache.keys()) if (Number(key.split("|").pop()) < today0 - 40 * DAY) closedCache.delete(key);
  if (ohlcvDay !== today0) { ohlcvCache.clear(); ohlcvDay = today0; }
}

// ---------- small helpers ----------
const sum = (a) => a.reduce((x, y) => x + (y || 0), 0);
const ymd = (t) => new Date(t * 1000).toISOString().slice(0, 10);

export function volumeCheck(item, window, defs = DEFINITIONS) {
  const vol = num(item[`volume_${window}_usd`]);
  const trades = num(item[`trade_${window}_count`]);
  if (vol <= 0) return null;
  if (trades <= 0 || vol / trades > defs.maxAvgTrade) return "implausible_trade_size";
  const holders = num(item.holder);
  if (holders < defs.minHolders) return "few_holders";
  if (vol / holders > defs.maxPerHolder[window]) return "volume_per_holder";
  return null;
}

export function breakoutCheck(item, defs = DEFINITIONS) {
  const mcap = num(item.market_cap);
  const liq = num(item.liquidity);
  if (mcap < defs.breakoutMinMcap) return "below_mcap";
  if (liq < defs.breakoutMinLiquidity) return "thin_liquidity";
  if (mcap / liq > defs.breakoutMaxMcapToLiquidity) return "mcap_liquidity_mismatch";
  if (num(item.unique_wallet_24h) < defs.breakoutMinWallets24h) return "few_active_wallets";
  if (num(item.volume_7d_usd) < defs.breakoutMinTurnover7d * mcap) return "low_turnover";
  return null;
}

const cleanLogo = (url) => (url && !FOREIGN_LOGO.test(url) ? url : null);

export function slim(item) {
  const info = item.meme_info || {};
  return {
    address: item.address, symbol: item.symbol, name: item.name, logo: cleanLogo(item.logo_uri),
    createdAt: info.creation_time ?? null, graduated: Boolean(info.graduated), graduatedAt: info.graduated_time ?? null,
    progress: info.progress_percent ?? null, marketCap: item.market_cap ?? null, liquidity: item.liquidity ?? null,
    holders: item.holder ?? null, change24h: item.price_change_24h_percent ?? null,
    volume1h: item.volume_1h_usd ?? null, volume24h: item.volume_24h_usd ?? null, volume7d: item.volume_7d_usd ?? null,
    volume30d: item.volume_30d_usd ?? null, trades24h: item.trade_24h_count ?? null, wallets24h: item.unique_wallet_24h ?? null,
  };
}

// ---------- registries (optional providers) ----------
const REGISTRY_READERS = { sapling: saplingCoins, hooked: hookedLaunches };

/** Registries this build reads: the profile's list, narrowed by RADAR_REGISTRIES (e.g. "sapling,hooked" or "none"). */
export function enabledRegistries(profile, env = process.env.RADAR_REGISTRIES) {
  const all = (profile.registries || []).map((r) => r.id);
  if (env === undefined || env === null || String(env).trim() === "") return all;
  const wanted = String(env).split(",").map((s) => s.trim().toLowerCase());
  return all.filter((id) => wanted.includes(id));
}

// ---------- the build ----------
/**
 * @param {object} cfg     { chain, profile, from, to } with from/to as unix seconds of UTC day starts (to inclusive)
 * @param {object} client  Birdeye client: get(path, {chain, params, cu}), post(path, {chain, body, cu}), calls(), cu()
 * @param {object} [opts]  { now (seconds), registries: {id: async () => coins} overrides, ohlcvMaxTokens }
 */
export function createBuild(cfg, client, opts = {}) {
  const started = opts.now ?? Math.floor(Date.now() / 1000);
  const today0 = started - (started % DAY);
  pruneCaches(today0);
  const { chain, profile } = cfg;
  const start = cfg.from;
  const includesToday = cfg.to + DAY >= today0;
  const end = includesToday ? today0 : cfg.to + DAY; // exclusive end of the complete days
  const nDays = Math.max(0, (end - start) / DAY);
  const dayStarts = Array.from({ length: nDays }, (_, d) => start + d * DAY);
  const slots = includesToday ? [...dayStarts, today0] : dayStarts; // + "today so far"
  const cohortDays = Math.min(COHORT_DAYS, nDays);
  const cohortStart = end - cohortDays * DAY;
  const defs = { ...DEFINITIONS, ohlcvMaxTokens: Math.min(DEFINITIONS.ohlcvMaxTokens, Number(opts.ohlcvMaxTokens) || DEFINITIONS.ohlcvMaxTokens) };
  const rails = profile.rails;
  const counted = rails.filter((r) => r.count_launches).map((r) => r.source);
  const listed = rails.filter((r) => !r.count_launches).map((r) => r.source);
  const claimerRails = new Set(rails.filter((r) => r.fee_claimers).map((r) => r.source));
  const fetchPage = memeFetcher(client, chain);
  const pager = () => new MemeList(fetchPage);
  const configs = configsFor(chain);
  const readers = { ...REGISTRY_READERS, ...(opts.registries || {}) };
  const otcReader = opts.registries?.otcPage || otcPage;

  const job = {
    key: cfg.key, chain, started, today0, start, end, includesToday, dayStarts, cohortDays, cohortStart,
    stageIndex: 0, stageState: null, readAt: {}, error: null, warning: null, payload: null,
    registryIds: enabledRegistries(profile, opts.registryEnv),
    reg: {}, providers: {},
    launched: [], counts: {}, grads: [], aliveCounts: {}, alive: [], universe: [], chainRows: new Map(),
  };
  for (const reg of profile.registries || []) if (!job.registryIds.includes(reg.id)) job.providers[reg.id] = "off";

  /** One rail's rows for one UTC day (or today so far); closed days come from the cache. */
  async function dayItems(source, field, a, b, extra, keepFn) {
    const closed = b % DAY === 0 && b <= Math.floor(Date.now() / 1000);
    const cacheKey = `${chain}|${field === "creation_time" ? "launch" : "grad"}|${source}|${a}`;
    if (closed && closedCache.has(cacheKey)) return closedCache.get(cacheKey);
    const rows = await enumerateBy(pager(), { source, ...(extra || {}) }, field, a, b, keepFn);
    if (closed) closedCache.set(cacheKey, rows);
    return rows;
  }

  // --- registry stage: coin lists, each optional ---
  function otcTasks() {
    const cached = registryCache.get(`${chain}|otc`);
    const state = { coins: new Map(cached ? cached.coins.map((c) => [c.mint, c.t]) : []), failed: false, incremental: Boolean(cached) };
    job.otcState = state;
    const page = (n) => ({
      label: `coin list page ${n}`,
      run: async (queue) => {
        if (state.failed) return;
        let res;
        try {
          res = await otcReader(n);
        } catch (error) {
          state.failed = error.message;
          return;
        }
        let hitKnown = false;
        for (const c of res.coins) {
          if (state.incremental && state.coins.has(c.mint)) hitKnown = true;
          else state.coins.set(c.mint, c.t);
        }
        if (n === 1 && !state.incremental && res.total) {
          const pages = Math.ceil(res.total / OTC_PAGE_SIZE);
          for (let p = 2; p <= pages; p++) queue.push(page(p));
        } else if (state.incremental && !hitKnown && res.coins.length >= OTC_PAGE_SIZE) {
          queue.push(page(n + 1)); // newest first: stop at the first page that reaches the cached list
        }
      },
    });
    return [page(1)];
  }

  const stages = [
    {
      id: "registries", label: "Reading launchpad coin lists", concurrency: 4,
      plan() {
        const tasks = [];
        for (const id of job.registryIds) {
          const cached = registryCache.get(`${chain}|${id}`);
          if (cached && Date.now() - cached.at < REGISTRY_TTL_MS) { job.reg[id] = cached.coins; job.providers[id] = "ok"; continue; }
          if (id === "otc") { tasks.push(...otcTasks()); continue; }
          if (!readers[id]) { job.providers[id] = "unavailable"; continue; }
          tasks.push({
            label: `${id} coin list`,
            run: async () => {
              try {
                const coins = await readers[id]();
                job.reg[id] = coins;
                job.providers[id] = "ok";
                registryCache.set(`${chain}|${id}`, { at: Date.now(), coins });
              } catch {
                job.providers[id] = "unavailable";
              }
            },
          });
        }
        return tasks;
      },
      after() {
        const st = job.otcState;
        if (!st) return;
        if (st.failed) { job.providers.otc = "unavailable"; return; }
        const coins = [...st.coins].map(([mint, t]) => ({ mint, t }));
        job.reg.otc = coins;
        job.providers.otc = "ok";
        registryCache.set(`${chain}|otc`, { at: Date.now(), coins });
      },
    },
    {
      id: "launches", label: "Listing launches day by day", concurrency: 6,
      plan: () => listed.flatMap((source) => slots.map((a) => ({
        label: `${source} ${ymd(a)}`,
        run: async () => { job.launched.push(...(await dayItems(source, "creation_time", a, Math.min(a + DAY, started), null, keepId))); },
      }))),
    },
    {
      id: "counts", label: "Counting launches on the busiest rails", concurrency: 6,
      plan: () => counted.flatMap((source) => {
        job.counts[source] = new Array(slots.length).fill(0);
        return slots.map((a, i) => ({
          label: `${source} ${ymd(a)}`,
          run: async () => {
            const b = Math.min(a + DAY, started);
            const closed = b === a + DAY;
            const cacheKey = `${chain}|count|${source}|${a}`;
            let n = closed ? closedCache.get(cacheKey) : undefined;
            if (n === undefined) {
              n = await countWindow(pager(), { source }, a, b);
              if (closed) closedCache.set(cacheKey, n);
            }
            job.counts[source][i] = n;
          },
        }));
      }),
    },
    {
      id: "grads", label: "Listing graduations day by day", concurrency: 6,
      plan: () => rails.flatMap(({ source }) => slots.map((a) => ({
        label: `${source} ${ymd(a)}`,
        run: async () => { job.grads.push(...(await dayItems(source, "graduated_time", a, Math.min(a + DAY, started), { graduated: "true" }, keep))); },
      }))),
      after() { job.readAt.counts = Math.floor(Date.now() / 1000); },
    },
    {
      id: "alive", label: "Checking which recent launches still trade", concurrency: 6,
      plan: () => rails.flatMap(({ source, count_launches: isCounted }) => dayStarts.slice(nDays - cohortDays).map((a) => ({
        label: `${source} ${ymd(a)}`,
        run: async () => {
          const base = { source, min_trade_24h_count: defs.aliveMinTrades24h };
          if (isCounted) {
            // await first: several days feed one total, and `x = x + await y` would drop increments
            const n = await countWindow(pager(), base, a, a + DAY);
            job.aliveCounts[source] = (job.aliveCounts[source] || 0) + n;
          } else {
            job.alive.push(...(await enumerateBy(pager(), base, "creation_time", a, a + DAY, keepId)));
          }
        },
      }))),
    },
    {
      id: "universe", label: "Reading every launchpad token with volume", concurrency: 6,
      plan() {
        const now = Math.floor(Date.now() / 1000);
        const realToday0 = now - (now % DAY);
        const recent = realToday0 - 60 * DAY;
        const bounds = [profile.all_time_start || 0, recent, ...Array.from({ length: 60 }, (_, d) => recent + (d + 1) * DAY), now + 1];
        return rails.map(({ source }) => ({
          label: `${source} head`,
          run: async (queue) => {
            const base = { source, min_volume_30d_usd: defs.volumeFloor30d };
            const [first, more] = await pager().page({ ...base, sort_by: "volume_30d_usd", sort_type: "desc" }, 0);
            if (!more) { job.universe.push(...first.map(keep)); return; } // small rails fit in one page
            for (let i = 0; i + 1 < bounds.length; i++) {
              const [a, b] = [bounds[i], bounds[i + 1]];
              queue.push({ label: `${source} ${ymd(a)}`, run: async () => { job.universe.push(...(await enumerateBy(pager(), base, "creation_time", a, b, keep))); } });
            }
          },
        }));
      },
      after() {
        const seen = new Set();
        job.universe = job.universe.filter((i) => (seen.has(i.address) ? false : (seen.add(i.address), true)));
        job.readAt.volume = Math.floor(Date.now() / 1000);
      },
    },
    {
      id: "configs", label: "Reading pool configs", concurrency: 6,
      plan() {
        const wanted = new Set();
        for (const list of [job.launched, job.grads, job.alive, job.universe]) {
          for (const i of list) if (claimerRails.has(i.meme_info?.source) && configOf(i) && !configs.has(configOf(i))) wanted.add(configOf(i));
        }
        const todo = [...wanted].sort();
        const tasks = [];
        for (let i = 0; i < todo.length; i += 100) {
          const batch = todo.slice(i, i + 100);
          tasks.push({ label: `configs ${i + 1}-${i + batch.length}`, run: async () => decodeBatch(client, chain, batch, configs) });
        }
        return tasks;
      },
      after() { measure(); },
    },
    {
      id: "ohlcv", label: "Reading daily candles", concurrency: 8,
      plan() {
        const todo = [...new Set(Object.values(job.picks).flat().map((i) => i.address))]
          .filter((a) => !ohlcvCache.has(`${chain}|${a}|${start}|${end}`));
        return todo.map((address) => ({
          label: address,
          run: async () => {
            let series = null;
            try {
              const data = await client.get(OHLCV, { chain, params: { address, type: "1D", currency: "usd", time_from: start, time_to: end - 1 }, cu: OHLCV_CU });
              series = new Array(nDays).fill(0);
              for (const c of data?.items || []) {
                const d = Math.floor((Number(c.unix_time) - start) / DAY);
                if (c.unix_time != null && d >= 0 && d < nDays) series[d] += num(c.v_usd);
              }
            } catch (error) {
              // a 4xx for one token (no candles) leaves it out, as the original did; anything else stops the build
              if (!(error.httpStatus >= 400 && error.httpStatus < 500 && ![401, 403, 429].includes(error.httpStatus))) throw error;
            }
            ohlcvCache.set(`${chain}|${address}|${start}|${end}`, series);
          },
        }));
      },
    },
    {
      id: "chain", label: "Reading chain-wide metrics", concurrency: 1,
      plan: () => [{
        label: "blockchain metrics",
        run: async () => {
          // a day's row is returned once the day has ended (unix_time + 1 day <= time): end = the range's last day included
          let t = includesToday ? started : end;
          while (job.chainRows.size < CHAIN_DAYS) {
            const data = await client.get(METRICS, { chain, params: { time_frame: "1D", count: 10, direction: "backward", time: t }, cu: METRICS_CU });
            const items = data?.items || [];
            if (!items.length) break;
            for (const it of items) job.chainRows.set(Number(it.unix_time), it);
            t = Math.min(...items.map((it) => Number(it.unix_time))) - 1;
          }
        },
      }],
      after() { job.readAt.chain = Math.floor(Date.now() / 1000); },
    },
  ];

  // ---------- volume pass and daily-volume picks (needs decoded configs) ----------
  function lineup() {
    const sets = {};
    for (const [id, coins] of Object.entries(job.reg)) sets[id] = new Set((coins || []).map((c) => c.mint));
    return new Lineup(profile, sets, configs);
  }

  function measure() {
    const ctx = lineup();
    job.ctx = ctx;
    const rowIds = profile.rows.map((r) => r.id);
    const vol = Object.fromEntries(rowIds.map((rid) => [rid, {
      windows: Object.fromEntries(WINDOWS.map((w) => [w, { volume: 0, trades: 0, tokens: 0 }])),
      volume1h: 0, excluded: Object.fromEntries(WINDOWS.map((w) => [w, {}])), credible30d: [], breakouts: 0,
    }]));
    const rowOf = (item) => { const rid = ctx.assign(item); return vol[rid] ? rid : profile.group_row; };
    for (const item of job.universe) {
      const slot = vol[rowOf(item)];
      for (const w of WINDOWS) {
        const v = num(item[`volume_${w}_usd`]);
        if (v <= 0) continue;
        const reason = volumeCheck(item, w, defs);
        if (reason) {
          const b = (slot.excluded[w][reason] ??= { tokens: 0, volume: 0 });
          b.tokens += 1;
          b.volume += v;
          continue;
        }
        slot.windows[w].volume += v;
        slot.windows[w].trades += Math.trunc(num(item[`trade_${w}_count`]));
        slot.windows[w].tokens += 1;
      }
      if (volumeCheck(item, "24h", defs) === null) slot.volume1h += num(item.volume_1h_usd);
      if (num(item.volume_30d_usd) > 0 && volumeCheck(item, "30d", defs) === null) slot.credible30d.push(item);
      const created = infoTime(item, "creation_time") || 0;
      if (cohortStart <= created && created < end && breakoutCheck(item, defs) === null) slot.breakouts += 1;
    }
    job.picks = {};
    for (const [rid, slot] of Object.entries(vol)) {
      const tokens = [...slot.credible30d].sort((a, b) => num(b.volume_30d_usd) - num(a.volume_30d_usd));
      const total = sum(tokens.map((i) => num(i.volume_30d_usd)));
      const chosen = [];
      let acc = 0;
      for (const i of tokens) {
        if (acc >= defs.ohlcvCoverage * total || chosen.length >= defs.ohlcvMaxTokens) break;
        chosen.push(i);
        acc += num(i.volume_30d_usd);
      }
      job.picks[rid] = chosen;
      slot.coverage = { tokens: chosen.length, of: tokens.length, share: total ? acc / total : null };
    }
    job.vol = vol;
  }

  // ---------- compose (fetch_radar.build after the passes) ----------
  function compose() {
    const ctx = job.ctx;
    const rowIds = profile.rows.map((r) => r.id);
    const rows = Object.fromEntries(rowIds.map((rid) => [rid, {
      launch: new Array(nDays).fill(0), grad: new Array(nDays).fill(0), today: { launches: 0, grads: 0 },
      cohort: { launched: 0, graduated: 0, alive: 0, breakouts: 0 }, members: new Map(), recentGrads: [],
    }]));
    const rowOf = (item) => { const rid = ctx.assign(item); return rows[rid] ? rid : profile.group_row; };
    const dayIndex = (t) => {
      if (t == null) return null;
      const d = Math.floor((Number(t) - start) / DAY);
      return d >= 0 && d < nDays ? d : null;
    };
    const registries = profile.registries || [];
    const registryRows = new Set(registries.map((r) => r.row));
    const regOk = (id) => job.providers[id] === "ok";

    // launches: listed rails; registry rows count from their own lists
    const listedMints = new Map(); // source → Set(mints) of listed launches
    for (const item of job.launched) {
      const source = item.meme_info?.source;
      if (!listedMints.has(source)) listedMints.set(source, new Set());
      listedMints.get(source).add(item.address);
    }
    const farmWindow = job.launched.filter((i) => {
      const t = infoTime(i, "creation_time") || 0;
      return cohortStart <= t && t < end && claimerRails.has(i.meme_info?.source);
    });
    const farms = farmClaimers(farmWindow, configs, { minTokens: defs.farmMinTokens, minGradShare: defs.farmMinGradShare });
    for (const item of job.launched) {
      const rid = rowOf(item);
      if (registryRows.has(rid)) continue; // registry launches come from the registries
      const t = infoTime(item, "creation_time");
      const d = dayIndex(t);
      if (d !== null) rows[rid].launch[d] += 1;
      else if (includesToday && t && t >= today0) rows[rid].today.launches += 1;
      if (rid === profile.group_row && t && t >= start) {
        const m = ctx.member(item) || "Other";
        rows[rid].members.set(m, (rows[rid].members.get(m) || 0) + 1);
      }
    }

    // launches: counted rails, minus the registry coins carved out of them
    const slotOf = (t) => {
      if (!t || t < start) return null;
      const d = Math.floor((t - start) / DAY);
      if (d < nDays) return d;
      return includesToday && t >= today0 ? nDays : null; // nDays = the "today" slot
    };
    for (const source of counted) {
      const rail = rails.find((r) => r.source === source);
      const carve = new Array(slots.length).fill(0);
      for (const reg of registries.filter((r) => r.carve_from === source && regOk(r.id))) {
        const own = new Array(slots.length).fill(0);
        const onOtherRails = new Set((reg.listed_on || []).flatMap((s) => [...(listedMints.get(s) || [])]));
        for (const c of job.reg[reg.id] || []) {
          const s = slotOf(c.t || 0);
          if (s === null) continue;
          own[s] += 1;
          if (!onOtherRails.has(c.mint)) carve[s] += 1;
        }
        own.forEach((v, s) => { if (s < nDays) rows[reg.row].launch[s] = v; else rows[reg.row].today.launches = v; });
      }
      job.counts[source].forEach((n, s) => {
        const value = Math.max(0, n - carve[s]);
        if (s < nDays) rows[rail.row].launch[s] = value;
        else rows[rail.row].today.launches = value;
      });
    }
    for (const reg of registries.filter((r) => !r.carve_from && regOk(r.id))) {
      for (const c of job.reg[reg.id] || []) {
        const d = dayIndex(c.t);
        if (d !== null) rows[reg.row].launch[d] += 1;
        else if (includesToday && c.t >= today0) rows[reg.row].today.launches += 1;
      }
    }

    // graduations, by graduation time
    let farmGrads = 0;
    for (const item of job.grads) {
      const rid = rowOf(item);
      const t = infoTime(item, "graduated_time");
      const d = dayIndex(t);
      if (d !== null) rows[rid].grad[d] += 1;
      else if (includesToday && t && t >= today0) rows[rid].today.grads += 1;
      const created = infoTime(item, "creation_time") || 0;
      if (cohortStart <= created && created < end) rows[rid].cohort.graduated += 1;
      if (rid === profile.farm_row && t && cohortStart <= t && t < end && farms.has(feeClaimer(item, configs))) farmGrads += 1;
    }
    const latest = [...job.grads].sort((a, b) => (infoTime(b, "graduated_time") || 0) - (infoTime(a, "graduated_time") || 0));
    for (const item of latest) {
      const r = rows[rowOf(item)].recentGrads;
      if (r.length < RECENT_GRADS) r.push(slim(item));
    }

    // the last week of the range, followed: still trading
    for (const source of counted) {
      const rail = rails.find((r) => r.source === source);
      rows[rail.row].cohort.alive += job.aliveCounts[source] || 0;
    }
    for (const item of job.alive) rows[rowOf(item)].cohort.alive += 1;
    for (const r of Object.values(rows)) r.cohort.launched = sum(r.launch.slice(nDays - cohortDays));
    for (const [rid, slot] of Object.entries(job.vol)) rows[rid].cohort.breakouts += slot.breakouts;

    // compose rows in the profile's order; rows fed by an unavailable coin list are left out
    const hidden = new Set(registries.filter((r) => !regOk(r.id)).map((r) => r.row));
    const out = [];
    for (const meta of profile.rows) {
      const rid = meta.id;
      if (hidden.has(rid)) continue;
      const r = rows[rid];
      const slot = job.vol[rid];
      let dailyVolume = new Array(nDays).fill(0);
      let missing = 0;
      for (const i of job.picks[rid]) {
        const series = ohlcvCache.get(`${chain}|${i.address}|${start}|${end}`);
        if (!series) { missing += 1; continue; }
        dailyVolume = dailyVolume.map((a, k) => a + series[k]);
      }
      const hasVolume = !meta.volume_only_if_traded || slot.windows["30d"].tokens > 0;
      const top = [...slot.credible30d]
        .sort((a, b) => (volumeCheck(b, "24h", defs) === null ? num(b.volume_24h_usd) : 0) - (volumeCheck(a, "24h", defs) === null ? num(a.volume_24h_usd) : 0));
      const { method, label, rail, source, id } = meta;
      const payload = {
        id, label, rail, source, method,
        daily: { launches: r.launch, grads: r.grad, volume: hasVolume ? dailyVolume.map(Math.round) : null },
        today: r.today,
        windows: hasVolume ? Object.fromEntries(WINDOWS.map((w) => [w, { volume: Math.round(slot.windows[w].volume), trades: slot.windows[w].trades, tokens: slot.windows[w].tokens }])) : null,
        volume1h: hasVolume ? Math.round(slot.volume1h) : null,
        excluded: Object.fromEntries(WINDOWS.map((w) => [w, Object.fromEntries(Object.entries(slot.excluded[w]).map(([k, b]) => [k, { tokens: b.tokens, volume: Math.round(b.volume) }]))])),
        volumeCoverage: hasVolume ? { ...slot.coverage, missing } : null,
        cohort: r.cohort,
        top: top.slice(0, TOP_TOKENS).map(slim),
        recentGrads: r.recentGrads,
      };
      if (rid === profile.group_row) payload.members = [...r.members].sort((a, b) => b[1] - a[1]).map(([name, launches]) => ({ name, launches }));
      if (rid === profile.farm_row) {
        const fw = farmWindow.filter((i) => rowOf(i) === rid);
        payload.farms = { claimers: farms.size, launches: fw.filter((i) => farms.has(feeClaimer(i, configs))).length, launchesOfRow: fw.length, grads: farmGrads };
      }
      const reg = registries.find((x) => x.row === rid && x.reported);
      if (reg) {
        const coins = job.reg[reg.id] || [];
        payload.reported = { tokensAllTime: coins.length, graduatedAllTime: coins.filter((c) => c.status === "graduated").length };
      }
      out.push(payload);
    }

    const days = [...job.chainRows.keys()].sort((a, b) => a - b).slice(-CHAIN_DAYS);
    const finished = Math.floor(Date.now() / 1000);
    return {
      meta: {
        title: `${profile.label} Launchpad Radar`, chain, source: "Birdeye Data", mode: "live",
        snapshotAt: started, finishedAt: finished, today0, readAt: job.readAt, days: dayStarts,
        range: { from: ymd(start), to: ymd(end - DAY), includesToday, cohortDays },
        providers: job.providers,
        calls: client.calls(), computeUnits: client.cu(), endpoints: ENDPOINTS,
      },
      definitions: defs,
      chain: {
        days,
        trades: days.map((d) => num(job.chainRows.get(d).trade_count)),
        activeTokens: days.map((d) => num(job.chainRows.get(d).active_trading_tokens)),
        stablecoinMcap: days.map((d) => Math.round(num(job.chainRows.get(d).stable_coin_market_cap))),
        volumeRaw: days.map((d) => Math.round(num(job.chainRows.get(d).volume_usd))),
      },
      rows: out,
    };
  }

  // ---------- runner ----------
  async function runStage(stage, deadline) {
    if (!job.stageState) {
      const queue = stage.plan();
      job.stageState = { queue, total: queue.length, done: 0, error: null };
    }
    const st = job.stageState;
    // tasks may queue follow-ups (the next page of a coin list, the slices of a busy rail)
    const queue = { push: (task) => { st.queue.push(task); st.total += 1; } };
    let inFlight = 0;
    const worker = async () => {
      while (Date.now() < deadline && !st.error) {
        const task = st.queue.shift();
        if (!task) {
          if (!inFlight) return;
          await new Promise((r) => setTimeout(r, 50)); // a running task may still queue follow-ups
          continue;
        }
        inFlight += 1;
        try {
          await task.run(queue);
          st.done += 1;
        } catch (error) {
          st.queue.unshift(task); // kept for the next step
          st.error ??= error;
        } finally {
          inFlight -= 1;
        }
      }
    };
    await Promise.all(Array.from({ length: stage.concurrency || 4 }, worker));
    if (st.error) {
      const error = st.error;
      st.error = null; // the failed task is back in the queue for the next step
      throw error;
    }
    if (st.queue.length) return false;
    stage.after?.();
    job.stageState = null;
    return true;
  }

  return {
    job,
    /** Run tasks for up to `budgetMs`; resolves to status(). Errors are kept on the build. */
    async step(budgetMs = 35_000) {
      if (job.payload || job.error) return this.status();
      const deadline = Date.now() + budgetMs;
      try {
        while (job.stageIndex < stages.length && Date.now() < deadline) {
          const done = await runStage(stages[job.stageIndex], deadline);
          if (done) job.stageIndex += 1;
        }
        if (job.stageIndex >= stages.length && !job.payload) job.payload = compose();
        job.warning = null;
      } catch (error) {
        // a rate limit or a timeout is passing: keep the build and carry on at the next step
        if (error.status === 429 || error.status === 504) job.warning = error.message;
        else job.error = error;
      }
      return this.status();
    },
    status() {
      if (job.error) return { status: "error", error: job.error };
      if (job.payload) return { status: "ready", payload: job.payload };
      const stage = stages[Math.min(job.stageIndex, stages.length - 1)];
      const st = job.stageState;
      return {
        status: "building",
        progress: {
          stage: stage.id, label: stage.label, stageNumber: job.stageIndex + 1, stages: stages.length,
          done: st ? st.done : 0, total: st ? st.total : null,
          calls: client.calls(), computeUnits: client.cu(), elapsedSeconds: Math.floor(Date.now() / 1000) - started,
          providers: job.providers,
          warning: job.warning || null,
        },
      };
    },
  };
}

/** Test hook: forget every instance cache. */
export function clearCaches() {
  closedCache.clear();
  configCache.clear();
  ohlcvCache.clear();
  registryCache.clear();
}
