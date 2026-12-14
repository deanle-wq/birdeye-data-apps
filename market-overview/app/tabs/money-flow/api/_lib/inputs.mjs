// Server-side input validation. The browser twin is ../../inputs.js.

// Birdeye returns money flow on Solana only. Checked 2026-12-04: the money-flow endpoint answers
// 400 "Chain base is not supported yet" on Base (the source saw the same on BSC and Ethereum), and
// the includes=money_flow surfaces return no money flow outside Solana. Add a chain here when Birdeye does.
export const CHAINS = ["solana"];
export const DEFAULT_CHAIN = "solana";
// Chains Birdeye serves for other data, so the refusal can say "not yet" instead of "unknown".
const OTHER_BIRDEYE_CHAINS = ["ethereum", "bsc", "base", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood", "sui"];

// The six cards; ?cards= picks any of them, so each card can run on its own.
export const CARDS = ["flow", "overview", "trade", "batch", "tags", "smart-list"];

// Card 1 tabs (source FRAMES) and card 2 columns (source OVERVIEW_FRAMES).
export const FRAME_VALUES = ["30m", "1h", "2h", "4h", "8h", "24h"];
export const DEFAULT_FLOW_FRAMES = ["1h", "4h", "8h", "24h"];
export const DEFAULT_OVERVIEW_FRAMES = ["1h", "4h", "24h"];
export const MAX_FLOW_FRAMES = 6;
export const MAX_OVERVIEW_FRAMES = 4;

// Cards 3 and 4 read one window of Trade Data; Birdeye returns these 8 money-flow frames there.
export const WINDOW_VALUES = ["1m", "5m", "30m", "1h", "2h", "4h", "8h", "24h"];
export const DEFAULT_WINDOW = "24h";

// Card 4: trade-data/multiple takes up to 20 addresses per call.
export const MAX_BATCH = 20;

// The money-flow wallet cohorts. In this API `smart_money` is the cohort the Wallet Tags Tracker
// and the wallet WebSocket call `smart_trader`; passing `smart_trader` here returns 400 "invalid tag".
export const WALLET_TAGS = ["all", "smart_money", "kol", "whales"];

// Card 5, Wallet Tags Tracker: its own tag names (smart_trader = money-flow smart_money).
export const TRACKER_TAGS = ["smart_trader", "kol", "sniper", "dev"];
export const DEFAULT_TRACKER_TAGS = ["smart_trader", "kol"];
// Lookback in hours, read in 1h buckets (Birdeye allows 90 days of hourly buckets; 50 buckets per page).
export const DEFAULT_HOURS = 24;
export const MAX_HOURS = 48;

// Card 6, Smart Money token list: one page of up to 20 rows.
export const INTERVALS = ["1d", "7d", "30d"];
export const DEFAULT_INTERVAL = "1d";
export const SORTS = ["smart_traders_no", "net_flow", "market_cap"];
export const DEFAULT_SORT = "smart_traders_no";
export const TRADER_STYLES = ["all", "risk_averse", "risk_balancers", "trenchers"];
export const DEFAULT_TRADER_STYLE = "all";
export const SMART_LIST_LIMIT = 20;

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const splitList = (value) => String(value || "").split(/[\s,;]+/).map((v) => v.trim()).filter(Boolean);

export function chain(value) {
  const id = String(value || DEFAULT_CHAIN).trim().toLowerCase();
  if (CHAINS.includes(id)) return id;
  if (OTHER_BIRDEYE_CHAINS.includes(id)) {
    throw new InputError(`Birdeye returns money flow on Solana only; ${id} is not supported yet.`);
  }
  throw new InputError(`"${id.slice(0, 20)}" is not a supported chain. Money flow is available on: ${CHAINS.join(", ")}.`);
}

/** The token of cards 1-3 and 5: URL `?address=` (the shell's parameter), `?token=` kept as an alias. */
export const tokenParam = (query = {}) => query.address ?? query.token;

export function token(value) {
  const address = String(value || "").trim();
  if (!address) throw new InputError("Enter a Solana token address.");
  if (!SOLANA_RX.test(address)) throw new InputError(`"${address.slice(0, 50)}" is not a Solana token address.`);
  return address;
}

export function tokens(value) {
  const list = splitList(value);
  if (!list.length) throw new InputError("Enter at least one Solana token address for the batch card.");
  const out = [];
  for (const address of list) {
    if (!SOLANA_RX.test(address)) throw new InputError(`"${address.slice(0, 50)}" is not a Solana token address.`);
    if (!out.includes(address)) out.push(address);
  }
  if (out.length > MAX_BATCH) throw new InputError(`Up to ${MAX_BATCH} tokens per batch call; you entered ${out.length}.`);
  return out;
}

function frameList(value, fallback, max, label) {
  const list = splitList(value).map((f) => f.toLowerCase());
  if (!list.length) return [...fallback];
  const bad = list.find((f) => !FRAME_VALUES.includes(f));
  if (bad) throw new InputError(`"${bad.slice(0, 10)}" is not a ${label} frame. Use: ${FRAME_VALUES.join(", ")}.`);
  const unique = FRAME_VALUES.filter((f) => list.includes(f)); // keep the natural order
  if (unique.length > max) throw new InputError(`Up to ${max} ${label} frames.`);
  return unique;
}

export const flowFrames = (value) => frameList(value, DEFAULT_FLOW_FRAMES, MAX_FLOW_FRAMES, "money flow");
export const overviewFrames = (value) => frameList(value, DEFAULT_OVERVIEW_FRAMES, MAX_OVERVIEW_FRAMES, "overview");

export function window(value) {
  const id = String(value || DEFAULT_WINDOW).trim().toLowerCase();
  if (!WINDOW_VALUES.includes(id)) throw new InputError(`"${id.slice(0, 10)}" is not a Trade Data window. Use: ${WINDOW_VALUES.join(", ")}.`);
  return id;
}

export function trackerTags(value) {
  const list = splitList(value).map((t) => t.toLowerCase());
  if (!list.length) return [...DEFAULT_TRACKER_TAGS];
  if (list.includes("smart_money")) {
    throw new InputError('The Wallet Tags Tracker calls this cohort "smart_trader"; use smart_trader instead of smart_money.');
  }
  const bad = list.find((t) => !TRACKER_TAGS.includes(t));
  if (bad) throw new InputError(`"${bad.slice(0, 20)}" is not a Wallet Tags Tracker tag. Use: ${TRACKER_TAGS.join(", ")}.`);
  return TRACKER_TAGS.filter((t) => list.includes(t));
}

export function hours(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_HOURS;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_HOURS) throw new InputError(`Hours must be a whole number from 1 to ${MAX_HOURS}.`);
  return n;
}

function oneOf(value, values, fallback, label) {
  const id = String(value || fallback).trim().toLowerCase();
  if (!values.includes(id)) throw new InputError(`"${id.slice(0, 20)}" is not a valid ${label}. Use: ${values.join(", ")}.`);
  return id;
}

export const interval = (value) => oneOf(value, INTERVALS, DEFAULT_INTERVAL, "Smart Money list interval");
export const sort = (value) => oneOf(value, SORTS, DEFAULT_SORT, "Smart Money list sort");
export const traderStyle = (value) => oneOf(value, TRADER_STYLES, DEFAULT_TRADER_STYLE, "trader style");
