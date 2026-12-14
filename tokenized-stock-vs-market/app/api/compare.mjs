import { guard } from "./_lib/guard.mjs";
// GET /api/compare?token=<address>&chain=<chain>&ticker=<TICKER>[&peers=chain:address,…|off][&perp=xyz:TICKER][&from=…&to=…][&pool=<address>][&marker=ISO|label]
// → the token's Birdeye candles against a reference, bar by bar, the gap while the US market is closed, each
//   closed stretch with its reopening, and an optional pool cross-check.
// Reference (default, Birdeye only): the median of the same stock's other tokens in US market hours, held at its
// last market-hours value while the market is closed. Or a Hyperliquid stock perp when `perp` is set (optional, no key; live around the clock; falls back to the Birdeye reference when Hyperliquid has no candles).
// Without any reference the token's own price is returned with `reference: null` and a warning.
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { INTERVAL_SECONDS, gapRows, packRows, pickInterval, poolCheck, session, stretches, summary } from "./_lib/compare.mjs";
import { fail, onlyGet, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import * as hyperliquid from "./_lib/providers/hyperliquid.mjs";
import * as peers from "./_lib/providers/peers.mjs";

const candle = (c) => ({ t: Number(c.unix_time), c: Number(c.c), v: Number(c.v_usd ?? 0) });

// One compare is a cheap read (3 or 4 Birdeye calls, plus one candle call per peer, at most 4), capped by the inputs:
// a window of at most MAX_DAYS (60) days, read in one candle call. To keep repeats cheap:
//   - the window is cut to whole minutes ("now" too), so a URL that differs by seconds is the same request;
//   - the same inputs are answered from memory for a while (a closed past window for an hour, a live one
//     for a minute), so a reload or a second viewer does not refetch what is on screen;
//   - ?refresh=1 (the reload button) skips that memory only for a live window and only after MIN_REFRESH_MS.
const memo = new Map();
const MEMO_MAX = 30;
const MIN_REFRESH_MS = 15_000;
// a window that opens while the market is closed needs the last market-hours price before it: the longest
// regular closure is a holiday weekend (Thursday 8pm to Tuesday 4am ET)
const LOOKBACK_SECONDS = 5 * 86400;
const minute = (unix) => Math.floor(unix / 60) * 60;

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGet(request, response)) return;
  try {
    const now = minute(Math.floor(Date.now() / 1000));
    const cfg = inputs.parse(request.query, now);
    cfg.from = minute(cfg.from);
    cfg.to = minute(cfg.to);
    if (cfg.to <= cfg.from) throw new inputs.InputError("The window must be at least one minute long.");
    const past = cfg.to < now - 86400;
    const ttl = past ? "public, s-maxage=3600, stale-while-revalidate=86400" : "public, s-maxage=60, stale-while-revalidate=120";
    const key = JSON.stringify(cfg);
    const hit = memo.get(key);
    const age = hit ? Date.now() - hit.at : Infinity;
    const refresh = request.query.refresh === "1" && !past && age >= MIN_REFRESH_MS;
    if (hit && !refresh && age < (past ? 3600_000 : 60_000)) return send(response, 200, hit.body, ttl);
    const body = await build(cfg, now);
    memo.delete(key);
    memo.set(key, { at: Date.now(), body });
    if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value);
    return send(response, 200, body, request.query.refresh === "1" ? "no-store" : ttl);
  } catch (error) {
    return fail(response, error);
  }
}

async function build(cfg, now) {
  const interval = pickInterval(cfg.from, cfg.to, now);
  const seconds = INTERVAL_SECONDS[interval];
  const window = { time_from: cfg.from, time_to: cfg.to };

  const [ohlcv, meta, pool] = await Promise.all([
    birdeye("/defi/v3/ohlcv", { address: cfg.token, type: interval, ...window, currency: "usd" }, cfg.chain).catch((error) => {
      if (error.status === 400) throw new BirdeyeError(`Birdeye has no candles for ${cfg.token} on ${cfg.chain}. ${error.message}`, 404);
      throw error;
    }),
    // identity is cosmetic: a failed call leaves the ticker as the title
    birdeye("/defi/v3/token/meta-data/single", { address: cfg.token }, cfg.chain).catch((error) => {
      if (error.status === 503) throw error;
      return null;
    }),
    cfg.pool ? birdeye("/defi/v3/ohlcv/pair", { address: cfg.pool, type: interval, ...window }, cfg.chain).catch(() => null) : null,
  ]);

  const token = (ohlcv?.items || []).map(candle).filter((c) => Number.isFinite(c.c) && c.c > 0).sort((a, b) => a.t - b.t);
  if (!token.length) {
    throw new BirdeyeError(`Birdeye has no ${interval} candles for ${cfg.token} on ${cfg.chain} in this window. Check the address, the chain and the dates.`, 404);
  }

  const warnings = [];
  let others = null; // the other tokens' live median, drawn next to the held reference
  let reference = cfg.perp ? await hyperliquid.candles(cfg.perp, cfg.from, cfg.to, interval) : null;
  if (cfg.perp && !reference) {
    warnings.push(`Hyperliquid had no ${cfg.perp} candles for this window${hyperliquid.enabled() ? "" : " (turned off with HYPERLIQUID=0)"}, so the reference is the other ${cfg.ticker} tokens on Birdeye.`);
  }
  if (!reference) {
    const list = cfg.peers === null ? [] : cfg.peers.length ? cfg.peers : await peers.find(cfg.ticker, { chain: cfg.chain, address: cfg.token });
    const from = session(token[0].t) === "closed" ? cfg.from - LOOKBACK_SECONDS : cfg.from;
    others = await peers.bars(list, cfg.ticker, from, cfg.to, interval, seconds);
    if (others?.open.length) {
      const { open, ...line } = others;
      reference = { ...line, bars: open };
    }
    else if (others) warnings.push(`The other ${cfg.ticker} tokens have no bar from US market hours in this window, so there is no stock price to hold. Start the window earlier.`);
  }
  const rows = gapRows(token, reference, others);
  if (!reference && !others) {
    warnings.push(cfg.peers === null
      ? "Reference turned off (peers=off): showing the token's Birdeye price only."
      : `No other ${cfg.ticker} token on Birdeye traded in this window${cfg.peers.length ? " (from the peers you listed)" : ""}: showing the token's Birdeye price only.`);
  } else if (reference?.peers?.length === 1) {
    warnings.push(`Only one other ${cfg.ticker} token traded in this window, so the reference is that token alone.`);
  }

  return {
    chain: cfg.chain,
    token: {
      address: cfg.token,
      symbol: meta?.symbol || null,
      name: meta?.name || null,
      logo: meta?.logo_uri || meta?.logoURI || null,
    },
    ticker: cfg.ticker,
    window: { from: cfg.from, to: cfg.to },
    interval,
    interval_seconds: seconds,
    marker: cfg.marker,
    reference: reference && {
      provider: reference.provider,
      symbol: reference.symbol,
      currency: "USD",
      interval: reference.interval,
      bars: reference.bars.length,
      peers: reference.peers || null,
      held_while_closed: reference.provider === "birdeye-peers",
    },
    stats: summary(rows, seconds),
    stretches: reference ? stretches(rows, seconds) : [],
    pool_check: cfg.pool ? { pool: cfg.pool, ...(poolCheck(token, (pool?.items || []).map((p) => ({ t: Number(p.unix_time), c: Number(p.c) }))) || { bars: 0 }) } : null,
    rows: packRows(rows),
    warnings,
    captured_at: new Date().toISOString(),
    source: reference?.provider === "hyperliquid" ? `Birdeye Data · x-chain: ${cfg.chain}; reference: Hyperliquid ${reference.symbol}` : `Birdeye Data · x-chain: ${cfg.chain}`,
  };
}
