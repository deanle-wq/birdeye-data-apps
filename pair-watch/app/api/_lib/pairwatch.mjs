// Pair Watch engine: every coin launched against one quote token on Solana, plus coins named after a
// theme that trade elsewhere, sorted into named themes.
// Engine: GTA VI Coin Watch (api/_lib/gta6.mjs). Every TTWO constant is now a field of `cfg`
// (api/_lib/inputs.mjs). The census is Birdeye's market list for the quote token (/defi/v2/markets),
// read in pages of 20; each build re-reads the busiest pages and a rotating slice of the rest.
// Changes from the engine are marked "library:".
import { birdeyeClient } from "./birdeye.mjs";

/* ── themes: first rule (in match order) that matches the token's name or symbol wins ── */
export function makeClassifier(cfg) {
  const rules = cfg.matchOrder.map((id) => [id, cfg.themes.find((t) => t.id === id).re]);
  return (name, symbol) => {
    const fields = [name, symbol].filter(Boolean).map((s) => String(s).trim());
    for (const [id, re] of rules) if (fields.some((f) => re.test(f))) return id;
    return "other";
  };
}
// copies share a name, not a ticker (DacityCoin launched as DCTY, DACT, DCTC, DCI…); aliases come from the input
export function makeFamilyKey(aliases = {}) {
  return (name, symbol) => {
    const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
    let k = norm(name) || norm(symbol); // a name of emoji or arrows falls back to the ticker
    k = k.replace(/(coin|token|official)$/g, "") || k;
    return aliases[k] || aliases[`${k}coin`] || k;
  };
}

/* ── tuning (not case-specific) ── */
const PAGE = 20; // /defi/v2/markets serves at most 20 rows per call
const HOT_PAGES = 25; // the busiest 500 markets, every build
const ROTATE_PAGES = 25; // plus 500 more from deeper in the list, round-robin
// library: a cold census is read in slices, at most this many pages and this much time per build, so one
// serverless call stays far under its 300 s limit; the page polls until the census is complete (the engine read
// it all at once from a script and bundled the result)
export const SCAN_PAGES = Math.max(25, Number(process.env.PAIR_SCAN_PAGES) || 250);
export const SCAN_BUDGET_MS = Math.max(5_000, Number(process.env.PAIR_SCAN_BUDGET_MS) || 20_000);
const SCAN_BATCH = 50;
// library: hard cap on one census, whoever starts it: at most this many market pages (20 markets each), the
// busiest first. 2,500 pages = 50,000 markets; TTWO had about 30,000 and ANTHROPIC about 10,000 on
// 2026-12-04. A larger quote token (USD1 lists about 218,000) is read down to the cap and the page says so.
// Server setting only (PAIR_MAX_CENSUS_PAGES); nothing in the request can raise it.
export const MAX_CENSUS_PAGES = Math.max(50, Number(process.env.PAIR_MAX_CENSUS_PAGES) || 2500);
const censusLimit = (reg) => Math.min(reg.total ?? Infinity, MAX_CENSUS_PAGES * PAGE);
const META_BUDGET_MS = SCAN_BUDGET_MS * 2; // names and logos for new tokens until 40 s into a build (at least 10 s), then the rest next build
const BONDING = new Set(["Pump Dot Fun", "Meteora Dynamic Bonding Curve", "Raydium Launchlab", "Raydium LaunchLab"]);
// the other side of a quote-token pool that is money, not a memecoin
const MONEY = new Set(["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH"]);
const MONEY_SYMBOLS = new Set(["SOL", "WSOL", "USDC", "USDT", "USD1", "PYUSD", "USDG", "USDS", "USDH"]);
const SEARCH_EVERY = 300; // seconds between search sweeps
const MIN_LIQ = 5_000; // search results below this are not shown (wash-traded shells report volume with no liquidity)
const MAX_TURNOVER = 50; // nor ones trading more than 50x their liquidity in a day
const LEADERBOARD = 500;
const MAX_DAYS = 365; // library: the daily chart starts at `since`, or at the first launch but at most a year back
const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sec = (iso) => (iso ? Math.floor(Date.parse(iso) / 1000) : null);
const be = (ctx, url, chain = "solana", options) => ctx.get(url, chain, options);
// library: logos hosted on (or proxied from) a secondary data provider's CDN are dropped; the page shows
// the coin's initials instead (same rule as the other library apps)
const cleanLogo = (u) => (u && !/gmgn/i.test(String(u)) ? u : null);

/* ── registry: everything a warm instance needs to answer without a full rescan, one per quote token ── */
export function emptyRegistry(quote) {
  // pools: address -> [token, source index, volume 24h, liquidity, trades 24h, created, last read, side]
  //   side (library): 0 = the quote token is the pool's quote, 1 = it is the pool's base
  // tokens: address -> [symbol, name, logo, meta read at]
  // library: scan_next is the census cursor while a cold census is read across builds (null when idle)
  return { version: 1, quote, total: null, depth: null, rot: HOT_PAGES * PAGE, full_at: null, scan_next: null, scan_failed: [], sources: [], pools: {}, tokens: {} };
}
const MAX_REGISTRIES = 4;
const registries = new Map(); // cfg.registryKey -> registry (most recently used last)
const locks = new WeakMap(); // registry -> promise of the build that is reading it
export function registryFor(cfg, seed = null) {
  let reg = seed || registries.get(cfg.registryKey);
  if (!reg) reg = emptyRegistry(cfg.quote);
  registries.delete(cfg.registryKey);
  registries.set(cfg.registryKey, reg);
  while (registries.size > MAX_REGISTRIES) registries.delete(registries.keys().next().value);
  return reg;
}
// two inputs on the same quote token share one census; their reads take turns
async function withRegistry(reg, fn) {
  const prev = locks.get(reg) || Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  locks.set(reg, prev.then(() => mine));
  await prev.catch(() => null);
  try { return await fn(); } finally { release(); }
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

/* ── census: markets quoted in the token ── */
const marketsUrl = (quote, offset) => `/defi/v2/markets?address=${quote}&time_frame=24h&sort_type=desc&sort_by=volume24h&offset=${offset}&limit=${PAGE}`;
function absorbMarkets(reg, items, now) {
  let fresh = 0;
  for (const it of items || []) {
    const b = it.base || {}, q = it.quote || {};
    const other = b.address === reg.quote ? q : q.address === reg.quote ? b : null;
    if (!other?.address || !it.address) continue;
    const side = q.address === reg.quote ? 0 : 1;
    let si = reg.sources.indexOf(it.source);
    if (si < 0) { reg.sources.push(it.source); si = reg.sources.length - 1; }
    if (!reg.pools[it.address]) fresh++;
    reg.pools[it.address] = [other.address, si, round(it.volume24h || 0), round(it.liquidity || 0), it.trade24h || 0, sec(it.createdAt), now, side];
    if (!reg.tokens[other.address]) reg.tokens[other.address] = [other.symbol || "", null, null, 0];
  }
  return fresh;
}
async function readPages(ctx, reg, offsets, now) {
  let rows = 0, fresh = 0, lastVol = null, zeroAt = null;
  const failed = [];
  const pages = await pool(offsets, 8, (o) => be(ctx, marketsUrl(reg.quote, o), "solana", { lane: "census", key: reg.quote }).then((d) => ({ o, d })).catch((e) => ({ o, e })));
  for (const { o, d, e } of pages) {
    if (e) { failed.push(o); ctx.errors.push(`${o}: ${e.message}`); continue; }
    if (Number.isFinite(d?.total)) reg.total = d.total;
    const items = d?.items || [];
    rows += items.length;
    fresh += absorbMarkets(reg, items, now);
    if (items.length) {
      lastVol = items[items.length - 1].volume24h || 0;
      if (lastVol === 0 && (zeroAt === null || o < zeroAt)) zeroAt = o;
    }
  }
  return { rows, fresh, zeroAt, failed };
}
// full scan: every market Birdeye lists for the quote token.
// library: resumable. It stops after `maxPages` pages or once `deadline` has passed (checked between
// batches) and continues from `reg.scan_next` on the next build; with no limits
// (scripts/write-snapshot.mjs) it is the engine's one-shot scan.
export async function fullScan(ctx, reg, now, log, { maxPages = Infinity, deadline = Infinity } = {}) {
  if (reg.scan_next === null || reg.scan_next === undefined) {
    const first = await be(ctx, marketsUrl(reg.quote, 0));
    reg.total = first?.total ?? 0;
    absorbMarkets(reg, first?.items, now);
    reg.depth = null;
    reg.scan_next = PAGE;
    reg.scan_failed = [];
  }
  const offsets = [];
  const limit = censusLimit(reg);
  for (let o = reg.scan_next; o < limit && offsets.length < maxPages; o += PAGE) offsets.push(o);
  let done = 0;
  while (done < offsets.length && (done === 0 || Date.now() < deadline)) { // at least one batch per build
    const batch = offsets.slice(done, done + SCAN_BATCH);
    const r = await readPages(ctx, reg, batch, now);
    done += batch.length;
    reg.scan_next = batch[batch.length - 1] + PAGE;
    reg.scan_failed.push(...r.failed);
    // pages come back busiest first, so the first page that ends at zero volume marks the active depth
    if (r.zeroAt !== null && reg.depth === null) reg.depth = r.zeroAt + PAGE * 10;
    log?.(`markets ${Math.min(reg.total, reg.scan_next).toLocaleString()} / ${reg.total.toLocaleString()} · ${Object.keys(reg.pools).length.toLocaleString()} pools · ${reg.scan_failed.length} pages to retry · ${ctx.lim.rate.toFixed(1)} rps`);
  }
  if (reg.scan_next < limit) return false; // more pages next build
  // pages that ran out of retries get two more passes once the burst limit has refilled
  let failed = reg.scan_failed;
  for (let pass = 0; pass < 2 && failed.length; pass++) {
    await sleep(3000);
    const r = await readPages(ctx, reg, failed, now);
    log?.(`retry pass ${pass + 1}: ${failed.length - r.failed.length} of ${failed.length} pages read · ${Object.keys(reg.pools).length.toLocaleString()} pools`);
    failed = r.failed;
  }
  reg.depth ??= limit;
  reg.capped = reg.total > limit; // library: the markets past the cap are not read
  reg.full_at = now;
  reg.full_missed = failed.length;
  reg.scan_next = null;
  reg.scan_failed = [];
  return true;
}
// live: the busiest pages every build, plus a rotating slice of the active depth
async function liveScan(ctx, reg, now) {
  const hot = Array.from({ length: HOT_PAGES }, (_, i) => i * PAGE);
  const depth = Math.max(reg.depth || 0, (HOT_PAGES + ROTATE_PAGES) * PAGE);
  const rot = [];
  let o = reg.rot >= depth || reg.rot < HOT_PAGES * PAGE ? HOT_PAGES * PAGE : reg.rot;
  let wrapped = false;
  for (let i = 0; i < ROTATE_PAGES; i++) {
    rot.push(o);
    o += PAGE;
    if (o >= depth) { o = HOT_PAGES * PAGE; wrapped = true; }
  }
  reg.rot = o;
  const r = await readPages(ctx, reg, [...hot, ...rot], now);
  // the active depth moves as markets go quiet or wake up: stop 10 pages past the first quiet page,
  // and look further when the rotation reaches the end without finding one
  if (r.zeroAt !== null && r.zeroAt >= HOT_PAGES * PAGE) reg.depth = Math.max(HOT_PAGES * PAGE * 2, r.zeroAt + PAGE * 10);
  else if (wrapped && r.zeroAt === null) reg.depth = Math.min(censusLimit(reg), depth + PAGE * 10);
  return { ...r, offsets: hot.length + rot.length };
}

/* ── token metadata (name, logo): read once per token, 50 per call ── */
// library: `deadline` stops starting new chunks; tokens left unread keep their market symbol and are
// read on the next build
const metaFails = new Map(); // token -> failed metadata reads
export async function fillMeta(ctx, reg, addrs, now, deadline = Infinity) {
  const need = addrs.filter((a) => !reg.tokens[a] || !reg.tokens[a][3]);
  const chunks = [];
  for (let i = 0; i < need.length; i += 50) chunks.push(need.slice(i, i + 50));
  await pool(chunks, 6, async (chunk) => {
    if (Date.now() > deadline) return;
    try {
      const d = await be(ctx, `/defi/v3/token/meta-data/multiple?list_address=${chunk.join(",")}`, "solana", { lane: "census", key: reg.quote });
      for (const a of chunk) {
        const m = d?.[a];
        const t = (reg.tokens[a] ||= ["", null, null, 0]);
        if (m) { t[0] = m.symbol || t[0]; t[1] = m.name || null; t[2] = cleanLogo(m.logo_uri); }
        t[3] = now; // read, even when Birdeye has no metadata
      }
    } catch (e) {
      ctx.errors.push(`meta: ${e.message}`);
      // library: a chunk that keeps failing is given up after 3 builds, so the census can still complete
      for (const a of chunk) {
        const n = (metaFails.get(a) || 0) + 1;
        metaFails.set(a, n);
        if (n >= 3 && reg.tokens[a]) { reg.tokens[a][3] = now; metaFails.delete(a); }
      }
    }
  });
  return need.length;
}

/* ── enrichment: market cap, holders, price change; cached per token for one refresh window ── */
const enriched = new Map(); // address -> { at, mc, price, holders, change, wallets }
function pruneEnriched(now) {
  if (enriched.size < 50_000) return; // library: many inputs on one instance must not grow this forever
  for (const [a, e] of enriched) if (now - e.at > 15 * 60_000) enriched.delete(a);
}
export async function enrich(ctx, addrs, ttl, chain = "solana") {
  const now = Date.now();
  pruneEnriched(now);
  const need = [...new Set(addrs)].filter((a) => { const e = enriched.get(a); return !e || now - e.at > ttl * 1000; });
  const chunks = [];
  for (let i = 0; i < need.length; i += 20) chunks.push(need.slice(i, i + 20));
  await pool(chunks, 6, async (chunk) => {
    const list = chunk.join(",");
    const [md, td] = await Promise.all([
      be(ctx, `/defi/v3/token/market-data/multiple?list_address=${list}`, chain).catch((e) => { ctx.errors.push(`market-data: ${e.message}`); return null; }),
      be(ctx, `/defi/v3/token/trade-data/multiple?list_address=${list}`, chain).catch((e) => { ctx.errors.push(`trade-data: ${e.message}`); return null; }),
    ]);
    if (!md && !td) return;
    for (const a of chunk) {
      // EVM responses can key the address in lower case
      const m = md?.[a] || md?.[a.toLowerCase()] || {}, t = td?.[a] || td?.[a.toLowerCase()] || {};
      enriched.set(a, {
        at: now,
        mc: round(m.market_cap ?? m.fdv ?? null),
        price: m.price ?? t.price ?? null,
        holders: m.holder ?? t.holder ?? null,
        change: round(t.price_change_24h_percent ?? null),
        wallets: t.unique_wallet_24h ?? null,
        last_trade: t.last_trade_unix_time ?? null,
      });
    }
  });
}
// every row on screen gets market cap and holders, whatever it is paired with: rows are grouped by chain,
// because Birdeye's multi-token endpoints read one chain per call (coins found by search can sit
// on Ethereum or BSC). A value the row already carries (a search hit's market cap) is kept when Birdeye has none.
export async function enrichRows(ctx, rows, ttl) {
  const byChain = new Map();
  for (const r of rows) { if (!r?.address) continue; const c = r.chain || "solana"; if (!byChain.has(c)) byChain.set(c, []); byChain.get(c).push(r.address); }
  await Promise.all([...byChain].map(([chain, addrs]) => enrich(ctx, addrs, ttl, chain).catch((e) => { ctx.errors.push(`enrich ${chain}: ${e.message}`); })));
}
const enrichOf = (a) => { const e = enriched.get(a); return e ? { mc: e.mc, price: e.price, holders: e.holders, change_24h: e.change, wallets_24h: e.wallets } : {}; };

/* ── theme-named tokens outside the quote-token census ── */
async function searchSweep(ctx, cfg, quoteTokens, classify, familyKey) {
  const rows = new Map();
  const keep = new Set(cfg.search.themes);
  await pool(cfg.search.keywords, 4, async (kw) => {
    try {
      const d = await be(ctx, `/defi/v3/search?chain=all&keyword=${encodeURIComponent(kw)}&target=token&sort_by=volume_24h_usd&sort_type=desc&offset=0&limit=20&search_mode=fuzzy`);
      for (const g of d?.items || []) for (const t of g.result || []) {
        if (!t.address || quoteTokens.has(t.address) || rows.has(t.address)) continue;
        const liq = t.liquidity || 0, vol = t.volume_24h_usd || 0;
        if (liq < MIN_LIQ || vol <= 0 || vol > liq * MAX_TURNOVER) continue;
        // the name has to match a theme, not just the ticker ("GTA" is also Giga Trump Aura)
        const cat = classify(t.name, "");
        if (!keep.has(cat)) continue;
        rows.set(t.address, {
          address: t.address, chain: t.network || "solana", symbol: t.symbol || "", name: t.name || "", logo: cleanLogo(t.logo_uri),
          category: cat, family: familyKey(t.name, t.symbol), pair: "other", graduated: true,
          created_at: t.creation_time ? sec(t.creation_time) : null,
          volume_24h: round(vol), liquidity: round(liq), trades_24h: t.trade_24h_count ?? t.trade_24h ?? null, pools: null,
          mc: round(t.market_cap ?? t.fdv ?? null), price: t.price ?? null, holders: t.holder ?? null, change_24h: round(t.price_change_24h_percent ?? null), wallets_24h: t.unique_wallet_24h ?? null,
        });
      }
    } catch (e) { ctx.errors.push(`search ${kw}: ${e.message}`); }
  });
  return [...rows.values()];
}

/* ── per-input state: the last build's rows, for the leaderboard route ── */
const MAX_SLOTS = 8;
const slots = new Map(); // cfg.key -> { cached, pending, allRows, byNew, composedAt, searchCache }
function slotFor(cfg) {
  let slot = slots.get(cfg.key);
  if (!slot) slot = { cached: null, pending: null, allRows: [], byNew: [], composedAt: null, searchCache: { at: 0, rows: [] } };
  slots.delete(cfg.key);
  slots.set(cfg.key, slot);
  while (slots.size > MAX_SLOTS) slots.delete(slots.keys().next().value);
  return slot;
}

/* ── compose ── */
export const SORTS = ["volume", "new", "liquidity"];
export const categoryIds = (cfg) => ["all", ...cfg.themes.map((t) => t.id), "other"];
export function leaderboardPage(cfg, { cat = "all", sort = "volume", q = "", family = "", offset = 0, limit = 100 } = {}) {
  const { allRows, byNew, composedAt } = slotFor(cfg);
  let list = sort === "new" ? byNew : sort === "liquidity" ? [...allRows].sort((a, b) => b.liquidity - a.liquidity) : allRows;
  if (cat !== "all") list = list.filter((r) => r.category === cat);
  if (family) list = list.filter((r) => r.family === family);
  const needle = String(q || "").trim().toLowerCase();
  if (needle) list = list.filter((r) => r.address.toLowerCase() === needle || r.symbol.toLowerCase().includes(needle) || (r.name || "").toLowerCase().includes(needle));
  const o = Math.max(0, Math.min(Math.floor(offset) || 0, Math.max(0, list.length - 1)));
  const l = Math.max(1, Math.min(Math.floor(limit) || 100, 200));
  return { cat, sort, q: needle, family, offset: o, limit: l, total: list.length, built_at: composedAt, rows: list.slice(o, o + l) };
}
// merge Birdeye's figures over a row; a null from Birdeye never wipes a value the row already carries
const mergeEnrich = (r) => {
  const out = { ...r };
  for (const [k, v] of Object.entries(enrichOf(r.address))) if (v !== null && v !== undefined) out[k] = v; else if (out[k] === undefined) out[k] = null;
  return out;
};
export const withEnrichment = (rows) => rows.map(mergeEnrich);

function tokenRows(reg, now, classify, familyKey, quoteSideOnly = false) {
  const agg = new Map();
  for (const [poolAddr, p] of Object.entries(reg.pools)) {
    const [token, si, vol, liq, trades, created, seen, side] = p;
    if (MONEY.has(token) || MONEY_SYMBOLS.has((reg.tokens[token]?.[0] || "").toUpperCase())) continue;
    // library: an input can keep only pools priced in the quote token (coin/QUOTE), as Anthropic Pair Watch did;
    // the engine also counted pools where the quote token is the base (QUOTE/coin)
    if (quoteSideOnly && side === 1) continue;
    const stale = now - seen > 26 * 3600; // a 24h number read more than a day ago no longer describes the last 24h
    const r = agg.get(token) || { vol: 0, liq: 0, trades: 0, created: Infinity, graduated: false, pools: 0, seen: 0, top: null, topVol: -1 };
    r.vol += stale ? 0 : vol; r.liq += liq; r.trades += stale ? 0 : trades; r.pools++;
    r.created = Math.min(r.created, created ?? Infinity);
    r.seen = Math.max(r.seen, seen);
    if (!BONDING.has(reg.sources[si])) r.graduated = true;
    if (vol > r.topVol) { r.topVol = vol; r.top = poolAddr; }
    agg.set(token, r);
  }
  const rows = [];
  for (const [address, r] of agg) {
    const [symbol, name, logo] = reg.tokens[address] || ["", null, null];
    rows.push({
      address, chain: "solana", symbol: symbol || "?", name: name || "", logo: logo || null,
      category: classify(name, symbol), family: familyKey(name, symbol), pair: "quote", graduated: r.graduated,
      created_at: Number.isFinite(r.created) ? r.created : null, volume_24h: round(r.vol), liquidity: round(r.liq), trades_24h: r.trades, pools: r.pools, pool: r.top, read_at: r.seen,
    });
  }
  return rows;
}

function compose(reg, cfg, slot, { quote, extra, ctx, scan, refreshSeconds, started, now, classify, familyKey }) {
  const pairRows = tokenRows(reg, now, classify, familyKey, cfg.quoteSideOnly);
  const rows = [...pairRows, ...extra];
  rows.sort((a, b) => b.volume_24h - a.volume_24h || b.liquidity - a.liquidity);
  slot.allRows = rows;
  slot.byNew = [...rows].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  slot.composedAt = new Date(now * 1000).toISOString();

  // families: one name launched many times; first launch vs the busiest copy
  const fam = new Map();
  for (const r of pairRows) {
    if (!r.family || r.family.length < 2) continue;
    const f = fam.get(r.family) || { key: r.family, copies: 0, traded: 0, volume: 0, first: null, top: null, names: new Map(), category: r.category };
    f.copies++; f.volume += r.volume_24h; if (r.volume_24h > 0) f.traded++;
    if (r.created_at && (!f.first || r.created_at < f.first.created_at)) f.first = r;
    if (!f.top || r.volume_24h > f.top.volume_24h) f.top = r;
    f.names.set(r.name || r.symbol, (f.names.get(r.name || r.symbol) || 0) + 1);
    fam.set(r.family, f);
  }
  for (const r of pairRows) {
    const f = fam.get(r.family);
    r.copies = f?.copies || 1;
    r.is_first = Boolean(f && f.copies >= 3 && f.first === r);
  }
  const families = [...fam.values()].filter((f) => f.copies >= 3).sort((a, b) => b.volume - a.volume).slice(0, 12).map((f) => ({
    key: f.key, name: [...f.names.entries()].sort((a, b) => b[1] - a[1])[0][0], category: f.category, copies: f.copies, traded: f.traded, volume_24h: round(f.volume),
    first: f.first, top: f.top, top_share: f.volume ? round(f.top.volume_24h / f.volume, 4) : null,
  }));

  // launches per hour (last 72 h) and per day (since `since`)
  const hourly = new Map(), daily = new Map();
  let firstLaunch = Infinity;
  for (const r of pairRows) {
    if (!r.created_at) continue;
    const h = Math.floor(r.created_at / 3600) * 3600, d = Math.floor(r.created_at / 86400) * 86400;
    hourly.set(h, (hourly.get(h) || 0) + 1);
    daily.set(d, (daily.get(d) || 0) + 1);
    firstLaunch = Math.min(firstLaunch, r.created_at);
  }
  const lastHour = Math.floor(now / 3600) * 3600;
  const timeline = [];
  for (let t = lastHour - 71 * 3600; t <= lastHour; t += 3600) {
    const born = pairRows.filter((r) => r.created_at >= t && r.created_at < t + 3600);
    const best = born.reduce((m, r) => (!m || r.volume_24h > m.volume_24h ? r : m), null);
    timeline.push({ t, launches: hourly.get(t) || 0, top: best ? { symbol: best.symbol, name: best.name, volume_24h: best.volume_24h } : null });
  }
  const since = cfg.since ?? (Number.isFinite(firstLaunch) ? Math.max(firstLaunch, now - MAX_DAYS * 86400) : now);
  const days = [];
  for (let d = Math.floor(since / 86400) * 86400; d <= Math.floor(now / 86400) * 86400; d += 86400) days.push({ t: d, launches: daily.get(d) || 0 });

  const symbol = quote?.symbol || "quote-token";
  const otherLabel = cfg.otherLabel || (cfg.themes.length ? `Other ${symbol} pairs` : `${symbol} pairs`);
  const otherNote = cfg.otherNote || `Launched against ${symbol} but not matched by a theme rule.`;
  const themeList = [...cfg.themes.map((t) => ({ id: t.id, label: t.label, note: t.note })), { id: "other", label: otherLabel, note: otherNote }];
  const cats = themeList.map((c) => {
    const inCat = rows.filter((r) => r.category === c.id);
    return { ...c, tokens: inCat.length, traded: inCat.filter((r) => r.volume_24h > 0).length, volume_24h: round(inCat.reduce((s, r) => s + r.volume_24h, 0)), top: inCat.slice(0, 3) };
  });
  const memeVol = pairRows.reduce((s, r) => s + r.volume_24h, 0);
  const m = cfg.milestone?.at ?? null;
  const sinceMilestone = m === null ? null : pairRows.filter((r) => r.created_at >= m).length;
  const peak = timeline.reduce((acc, p) => (p.launches > (acc?.launches ?? -1) ? p : acc), null);
  const oldest = Object.values(reg.pools).reduce((acc, p) => Math.min(acc, p[6]), Infinity);
  // library: the pages this census reads, at most MAX_CENSUS_PAGES (pages_listed is everything Birdeye lists)
  const pagesTotal = reg.total === null ? null : Math.ceil(censusLimit(reg) / PAGE);
  // names decide the themes, so the census is complete only once every coin's name has been read
  const namesPending = Object.values(reg.tokens).filter((t) => !t[3]).length;

  return {
    meta: {
      generated_at: slot.composedAt, built_at: now, build_ms: Date.now() - started, birdeye_calls: ctx.calls, settled_rps: round(ctx.lim.rate, 1),
      refresh_seconds: refreshSeconds, markets_total: reg.total, markets_known: Object.keys(reg.pools).length, active_depth: reg.depth, full_missed_pages: reg.full_missed ?? null,
      pages_read: scan?.offsets ?? null, rows_read: scan?.rows ?? null, new_pools: scan?.fresh ?? null, full_scan_at: reg.full_at,
      oldest_read_at: Number.isFinite(oldest) ? oldest : null, errors: ctx.errors.slice(0, 5),
      // library: census progress while a cold census is read across builds
      census: {
        complete: Boolean(reg.full_at) && namesPending === 0, markets_complete: Boolean(reg.full_at), names_pending: namesPending, tokens_known: Object.keys(reg.tokens).length,
        pages_read: reg.full_at ? pagesTotal : Math.min(pagesTotal ?? 0, Math.ceil((reg.scan_next ?? 0) / PAGE)), pages_total: pagesTotal, scan_pages_per_build: SCAN_PAGES, scan_seconds_per_build: SCAN_BUDGET_MS / 1000,
        pages_listed: reg.total === null ? null : Math.ceil(reg.total / PAGE), max_pages: MAX_CENSUS_PAGES, capped: reg.total !== null && reg.total > MAX_CENSUS_PAGES * PAGE,
      },
    },
    config: {
      id: cfg.id, quote: cfg.quote, chain: cfg.chain, since, milestone: cfg.milestone, events: cfg.events,
      baselines: cfg.baselines.map((b) => ({ ...b, ready: now >= b.at + 60 })), copy: cfg.copy,
      has_themes: cfg.themes.length > 0, match_order: cfg.matchOrder, search_keywords: cfg.search.keywords, quote_side_only: cfg.quoteSideOnly,
    },
    quote,
    totals: {
      tokens: pairRows.length, traded_24h: pairRows.filter((r) => r.volume_24h > 0).length, graduated: pairRows.filter((r) => r.graduated).length,
      volume_24h: round(memeVol), liquidity: round(pairRows.reduce((s, r) => s + r.liquidity, 0)),
      quote_share: quote?.volume_24h ? round(memeVol / quote.volume_24h, 4) : null,
      since_milestone: sinceMilestone, launches_last_hour: hourly.get(lastHour) || 0, launches_prev_hour: hourly.get(lastHour - 3600) || 0,
      peak_hour: peak ? { t: peak.t, launches: peak.launches } : null, families: fam.size, extra: extra.length,
      before_milestone_daily: m === null ? null : round(days.filter((d) => d.t < m - 86400 * 1 && d.t >= m - 86400 * 8).reduce((s, d) => s + d.launches, 0) / 7, 1),
    },
    categories: cats,
    families,
    timeline,
    days,
    leaderboard: rows.slice(0, LEADERBOARD),
    recent: slot.byNew.slice(0, 100),
  };
}

/* ── the quote token itself ── */
async function quoteOverview(ctx, cfg) {
  const d = await be(ctx, `/defi/token_overview?address=${cfg.quote}`, cfg.chain);
  return {
    address: cfg.quote, symbol: d.symbol, name: d.name, logo: cleanLogo(d.logoURI), price: d.price, change_24h: round(d.priceChange24hPercent),
    volume_24h: round(d.v24hUSD), volume_prev_24h: round(d.v24hUSD && d.v24hChangePercent != null ? d.v24hUSD / (1 + d.v24hChangePercent / 100) : null),
    holders: d.holder, markets: d.numberMarkets, liquidity: round(d.liquidity), trades_24h: d.trade24h, wallets_24h: d.uniqueWallet24h,
    // library: a Scaled UI quote (tokenized stocks) needs its multiplier to read its own candles (moves.mjs)
    scaled: Boolean(d.isScaledUiToken), multiplier: Number(d.multiplier) || 1,
  };
}

/* ── build ── */
export async function buildSnapshot({ cfg, key = process.env.BIRDEYE_API_KEY, refreshSeconds = 60, scanPages = SCAN_PAGES, seed = null, log } = {}) {
  const started = Date.now();
  const ctx = birdeyeClient(key);
  const reg = registryFor(cfg, seed);
  const slot = slotFor(cfg);
  const classify = makeClassifier(cfg);
  const familyKey = makeFamilyKey(cfg.familyAliases);
  // library: what a partial answer (current() with waitMs) needs while this build runs
  const building = { ctx, started, quote: null };
  slot.building = building;
  return withRegistry(reg, async () => {
    const now = Math.floor(Date.now() / 1000);
    const quoteP = quoteOverview(ctx, cfg).catch((e) => { ctx.errors.push(`quote: ${e.message}`); return null; });
    quoteP.then((q) => { building.quote = q; });
    let scan = null;
    if (!reg.full_at) await fullScan(ctx, reg, now, log, scanPages === Infinity ? {} : { maxPages: scanPages, deadline: started + SCAN_BUDGET_MS });
    else scan = await liveScan(ctx, reg, now);
    // names and logos for every token we have not read yet
    // at least 10 s of names after the census slice, even when 429s made the slice run long
    const metaN = await fillMeta(ctx, reg, Object.keys(reg.tokens), now, scanPages === Infinity ? Infinity : Math.max(started + META_BUDGET_MS, Date.now() + 10_000));
    if (metaN) log?.(`metadata for ${metaN} tokens`);
    const quoteSet = new Set(Object.values(reg.pools).map((p) => p[0]));
    if (cfg.search.keywords.length && (now - slot.searchCache.at > SEARCH_EVERY || scanPages === Infinity)) {
      slot.searchCache = { at: now, rows: await searchSweep(ctx, cfg, quoteSet, classify, familyKey) };
    }
    const payload = compose(reg, cfg, slot, { quote: await quoteP, extra: slot.searchCache.rows, ctx, scan, refreshSeconds, started, now, classify, familyKey });
    // market cap and holders for what the page shows first: the top 100, the theme leaders, the clone families
    const show = [...payload.leaderboard.slice(0, 100), ...payload.recent.slice(0, 30), ...payload.categories.flatMap((c) => c.top), ...payload.families.flatMap((f) => [f.first, f.top])].filter(Boolean);
    await enrichRows(ctx, show, refreshSeconds);
    payload.leaderboard = payload.leaderboard.map((r, i) => (i < 100 ? mergeEnrich(r) : r));
    payload.recent = withEnrichment(payload.recent);
    payload.categories = payload.categories.map((c) => ({ ...c, top: withEnrichment(c.top) }));
    payload.families = payload.families.map((f) => ({ ...f, first: f.first && withEnrichment([f.first])[0], top: f.top && withEnrichment([f.top])[0] }));
    payload.meta.birdeye_calls = ctx.calls;
    payload.meta.build_ms = Date.now() - started;
    return payload;
  }).finally(() => { if (slot.building === building) slot.building = null; });
}
export const currentRegistry = (cfg) => registries.get(cfg.registryKey) || null;
/** library: true when this instance already holds a census of the input's quote token. */
export const hasCensus = (cfg) => registries.has(cfg.registryKey);

/** library: the page payload from what the running build has read so far (no Birdeye call). */
function partialPayload(cfg, slot) {
  const reg = registries.get(cfg.registryKey) || emptyRegistry(cfg.quote);
  const b = slot.building;
  const ctx = b?.ctx || { calls: 0, errors: [], lim: { rate: 0 } };
  const quote = b?.quote || slot.cached?.payload.quote || null;
  const payload = compose(reg, cfg, slot, {
    quote, extra: slot.searchCache.rows, ctx, scan: null, refreshSeconds: REFRESH_SECONDS, started: b?.started ?? Date.now(),
    now: Math.floor(Date.now() / 1000), classify: makeClassifier(cfg), familyKey: makeFamilyKey(cfg.familyAliases),
  });
  payload.leaderboard = withEnrichment(payload.leaderboard);
  payload.recent = withEnrichment(payload.recent);
  return payload;
}

/* ── one build per window per input per warm instance, shared by every route ── */
export const REFRESH_SECONDS = Math.max(30, Number(process.env.PAIR_REFRESH_SECONDS) || 60);
// library: the longest a request waits for a running build before it answers with what is read so far
// (`building: true`); the build goes on and the page's next poll picks it up. Keeps every answer well
// inside the 300 s function limit, so a cold census never ends in a timeout.
export const RESPOND_MS = Math.max(5_000, Number(process.env.PAIR_RESPOND_MS) || 25_000);
// allowStale: answer from the last build while the next one runs (leaderboard pages should not wait
// for a rebuild; the page polls the snapshot view, which does wait, and refetches its page after).
// library: while the census is still being read, every request continues it instead of waiting a window.
export async function current(cfg, { allowStale = false, waitMs = Infinity } = {}) {
  const slot = slotFor(cfg);
  const cached = slot.cached;
  if (cached && cached.payload.meta.census.complete && Date.now() - cached.at < REFRESH_SECONDS * 1000) return { ...cached, hit: true };
  if (!slot.pending) {
    slot.pending = buildSnapshot({ cfg, refreshSeconds: REFRESH_SECONDS })
      .then((payload) => { slot.cached = { at: Date.now(), payload }; return slot.cached; })
      .finally(() => { slot.pending = null; });
    slot.pending.catch(() => null); // a background rebuild that fails must not crash the process
  }
  if (allowStale && slot.cached) return { ...slot.cached, hit: true };
  const pending = slot.pending;
  try {
    if (!Number.isFinite(waitMs)) return { ...(await pending), hit: false };
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, waitMs, null); });
    const done = await Promise.race([pending, late]).finally(() => clearTimeout(timer));
    if (done) return { ...done, hit: false };
    // still building: the last finished build if there is one, else what this build has read so far
    if (slot.cached) return { ...slot.cached, hit: true, building: true };
    return { at: Date.now(), payload: partialPayload(cfg, slot), hit: false, building: true };
  } catch (e) {
    if (slot.cached) return { ...slot.cached, hit: true, stale: true, error: e.message };
    // library: a rate limit (another quote token's census is running on the same key) is a wait, not a
    // failure: answer with what is read so far and let the page's next poll carry on
    if (e.status === 429) return { at: Date.now(), payload: partialPayload(cfg, slot), hit: false, building: true, waiting: true };
    throw e;
  }
}
export function enrichContext() {
  return birdeyeClient();
}
