// Server-side input validation. The browser twin is ../../inputs.js (same rules, same messages).
//   token   stock token address              chain   x-chain sent to Birdeye (default robinhood)
//   ticker  the stock's ticker (finds its other tokens on Birdeye)
//   peers   optional "chain:address,…" (at most 4) to fix the reference tokens; "off" for none; default: Birdeye search
//   perp    optional Hyperliquid stock perp ("xyz:NVDA"); when set it is the reference instead of the Birdeye tokens
//   from/to window (ISO date or date-time; date-only = 00:00 UTC; default the last 4 days, at most 60 days)
//   pool    optional USD-stable pool of the token, for the pool cross-check
//   marker  optional "ISO date-time|label" drawn on the charts

export const CHAINS = ["robinhood", "solana", "ethereum", "arbitrum", "base", "bsc"];
export const DEFAULT_CHAIN = "robinhood";
export const MAX_DAYS = 60;
export const DEFAULT_DAYS = 4;

const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TICKER_RX = /^\^?[A-Z][A-Z0-9.=-]{0,11}$/;
const MAX_PEERS = 4;
const DATE_RX = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

export function chain(value) {
  const id = String(value || DEFAULT_CHAIN).trim().toLowerCase();
  if (!CHAINS.includes(id)) throw new InputError(`"${id.slice(0, 20)}" is not a supported chain. Use one of: ${CHAINS.join(", ")}.`);
  return id;
}

export function address(value, chainId, what = "token") {
  const text = String(value || "").trim();
  if (!text) throw new InputError(`Enter a ${what} address.`);
  if (chainId === "solana") {
    if (!SOLANA_RX.test(text)) throw new InputError(`"${text.slice(0, 50)}" is not a Solana ${what} address.`);
  } else if (!EVM_RX.test(text)) {
    throw new InputError(`"${text.slice(0, 50)}" is not a ${chainId} ${what} address (0x followed by 40 hex characters).`);
  }
  return text;
}

export function ticker(value) {
  const text = String(value || "").trim().toUpperCase();
  if (!text) throw new InputError("Enter the reference stock ticker, for example NVDA.");
  if (!TICKER_RX.test(text)) throw new InputError(`"${text.slice(0, 20)}" is not a stock ticker (letters, digits, "." or "-", up to 12 characters).`);
  return text;
}

const PERP_RX = /^([a-z0-9]{1,10}:)?[A-Za-z0-9]{1,15}$/;

/** Optional Hyperliquid perp name ("xyz:NVDA"); "" or "off" → null (Birdeye reference). */
export function perp(value) {
  const text = String(value ?? "").trim();
  if (!text || /^(off|none|0)$/i.test(text)) return null;
  if (!PERP_RX.test(text)) throw new InputError(`"${text.slice(0, 30)}" is not a Hyperliquid market name (like xyz:NVDA).`);
  return text;
}

/** "chain:address,…" → [{chain, address}] (at most MAX_PEERS); "" → [] (search Birdeye); "off" → null. */
export function peers(value) {
  const text = String(value ?? "").trim();
  if (!text) return [];
  if (/^(off|none|0)$/i.test(text)) return null;
  const items = text.split(/[\s,]+/).filter(Boolean);
  if (items.length > MAX_PEERS) throw new InputError(`List at most ${MAX_PEERS} peer tokens.`);
  return items.map((item) => {
    const [c, a] = item.split(":");
    const chainId = chain(c);
    return { chain: chainId, address: address(a, chainId, "peer token"), symbol: null, name: null };
  });
}

function time(value, name) {
  const text = String(value || "").trim();
  if (!DATE_RX.test(text)) throw new InputError(`"${text.slice(0, 30)}" is not a date for ${name} (use 2026-11-06 or 2026-11-06T09:00:00Z).`);
  const ms = Date.parse(text.length === 10 ? `${text}T00:00:00Z` : /Z|[+-]\d{2}:\d{2}$/.test(text) ? text : `${text}Z`);
  if (!Number.isFinite(ms)) throw new InputError(`"${text.slice(0, 30)}" is not a real date for ${name}.`);
  return Math.floor(ms / 1000);
}

export function range(fromValue, toValue, now = Math.floor(Date.now() / 1000)) {
  let to = toValue ? time(toValue, "to") : now;
  if (to > now) to = now;
  const from = fromValue ? time(fromValue, "from") : to - DEFAULT_DAYS * 86400;
  if (from >= now) throw new InputError("The window starts in the future.");
  if (from >= to) throw new InputError("The window's start must be before its end.");
  if (to - from > MAX_DAYS * 86400) throw new InputError(`The window is longer than ${MAX_DAYS} days. Pick a shorter range.`);
  return { from, to };
}

export function marker(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const [when, ...rest] = text.split("|");
  const label = rest.join("|").trim().slice(0, 60) || "Marker";
  return { t: time(when, "marker"), label };
}

/** Every input from a query object, validated, with defaults applied. */
export function parse(query = {}, now = Math.floor(Date.now() / 1000)) {
  const chainId = chain(query.chain);
  const token = address(query.token, chainId);
  const tickerId = ticker(query.ticker);
  const peerList = peers(query.peers);
  const perpId = perp(query.perp);
  const pool = query.pool ? address(query.pool, chainId, "pool") : null;
  const { from, to } = range(query.from, query.to, now);
  return { chain: chainId, token, ticker: tickerId, peers: peerList, perp: perpId, pool, from, to, marker: marker(query.marker) };
}
