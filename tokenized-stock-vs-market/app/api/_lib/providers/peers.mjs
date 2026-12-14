// Reference price, Birdeye only: the other tokenized versions of the same stock that Birdeye tracks
// (xStocks, Robinhood, Ondo, Coinbase, bStocks…, on any chain). Per bar the reference is the median of
// their latest closes, so one issuer's own move does not become the reference.
//   find()  Birdeye search by ticker → up to MAX_PEERS tokens, or the caller's own list (`peers` input)
//   bars()  Birdeye OHLCV for each peer → one median line
// Birdeye has no stock-exchange price, so this stands in for it in US market hours, when the tokens track the
// stock; compare.mjs holds the last market-hours value while the market is closed.
import { openDay } from "../compare.mjs";
import { birdeye } from "../birdeye.mjs";

export const MAX_PEERS = 4;
export const MIN_VOLUME_USD = 10_000; // a peer must trade at least this much in 24h
export const PRICE_BAND = 0.25; // and sit within ±25% of the token's current price (drops other assets with the same ticker)
const LEVERED = /\b\d+(\.\d+)?x\b|leverag|inverse|\blong\b|\bshort\b|\bbull\b|\bbear\b/i;

/**
 * @param {string} ticker   e.g. "NVDA"
 * @param {{chain, address}} self   the token being checked (left out of its own reference)
 * @returns {Promise<{chain, address, symbol, name, volume_usd}[]>}
 */
export async function find(ticker, self) {
  const data = await birdeye("/defi/v3/search", {
    keyword: ticker, chain: "all", target: "token", sort_by: "volume_24h_usd", sort_type: "desc", limit: 20,
  }, "solana").catch(() => null);
  const base = ticker.replace(/[^A-Z0-9]/g, "");
  const selfKey = `${self.chain}:${self.address.toLowerCase()}`;
  const seen = new Set();
  const rows = [];
  for (const group of data?.items || []) {
    for (const t of group.result || []) {
      const key = `${t.network}:${String(t.address || "").toLowerCase()}`;
      const symbol = String(t.symbol || "").toUpperCase();
      const suffix = symbol.startsWith(base) ? symbol.slice(base.length) : null;
      if (seen.has(key) || suffix == null || !/^[A-Z]{0,3}$/.test(suffix) || LEVERED.test(`${t.name} ${t.symbol}`) || !(Number(t.price) > 0)) continue;
      seen.add(key);
      rows.push({ key, chain: t.network, address: t.address, symbol: t.symbol, name: t.name || null, price: Number(t.price), volume_usd: Math.round(Number(t.volume_24h_usd) || 0) });
    }
  }
  // search prices are current, so the band is measured against the token's current price (or the group's median)
  const anchor = rows.find((r) => r.key === selfKey)?.price ?? (rows.length ? median(rows.map((r) => r.price)) : 0);
  return rows
    .filter((r) => r.key !== selfKey && r.volume_usd >= MIN_VOLUME_USD && Math.abs(r.price / anchor - 1) <= PRICE_BAND)
    .slice(0, MAX_PEERS)
    .map(({ key, price, ...r }) => r);
}

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * @param {{chain, address, symbol, name}[]} peers
 * @returns {Promise<{provider, symbol, interval, seconds, bars: {t, c}[], open: {t, c}[], peers}|null>}
 */
export async function bars(peers, ticker, from, to, interval, seconds) {
  if (!peers?.length) return null;
  const lines = await Promise.all(peers.map((p) =>
    birdeye("/defi/v3/ohlcv", { address: p.address, type: interval, time_from: from, time_to: to, currency: "usd" }, p.chain)
      .then((d) => (d?.items || []).map((c) => ({ t: Number(c.unix_time), c: Number(c.c) })).filter((b) => b.c > 0).sort((a, b) => a.t - b.t))
      .catch(() => []),
  ));
  const used = peers.map((p, i) => ({ ...p, bars: lines[i].length })).filter((p) => p.bars);
  const live = lines.filter((l) => l.length);
  if (!live.length) return null;
  const times = [...new Set(live.flat().map((b) => b.t))].sort((a, b) => a - b);
  const idx = live.map(() => -1);
  const out = [];
  const open = [];
  for (const t of times) {
    const last = live.map((l, k) => {
      while (idx[k] + 1 < l.length && l[idx[k] + 1].t <= t) idx[k] += 1;
      return idx[k] < 0 ? null : l[idx[k]];
    }).filter(Boolean);
    out.push({ t, c: median(last.map((b) => b.c)) });
    // The stock price in market hours uses only trades made since the market last opened: a price a token
    // printed overnight or at the weekend, and then left unchanged, is not a market-hours price.
    const day = openDay(t);
    if (!day) continue;
    const fresh = last.filter((b) => openDay(b.t) === day).map((b) => b.c);
    if (fresh.length) open.push({ t, c: median(fresh) });
  }
  return { provider: "birdeye-peers", symbol: `${ticker} on-chain`, interval, seconds, bars: out, open, peers: used };
}
