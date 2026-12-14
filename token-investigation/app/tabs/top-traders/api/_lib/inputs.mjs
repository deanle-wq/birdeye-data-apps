// Server-side input validation. The browser twin is ../../inputs.js.

// Birdeye `x-chain` values this tab accepts. The source tools were Ethereum-only and Base-only.
export const CHAINS = ["solana", "ethereum", "base", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "robinhood"];
export const DEFAULT_CHAIN = "solana";

// /defi/v2/tokens/top_traders options. Checked live 2026-12-07: 24h, 3d, 7d; volume, total_pnl, realized_pnl.
// 30m to 12h and trade are the source menu; 90d and unrealized_pnl are used by a source tool.
export const TIME_FRAMES = ["30m", "1h", "4h", "12h", "24h", "3d", "7d", "90d"];
export const SORT_BY = ["volume", "trade", "total_pnl", "realized_pnl", "unrealized_pnl"];
export const SORT_TYPES = ["desc", "asc"];
export const PAGE = 10; // top_traders returns at most 10 rows per call
export const MAX_TRADERS = 100;
export const PNL_BATCH = 50; // /wallet/v2/pnl/multiple takes up to 50 wallets
export const DEFAULTS = { time_frame: "24h", sort_by: "volume", sort_type: "desc", limit: 50 };

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[a-fA-F0-9]{40}$/;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

export function chain(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return DEFAULT_CHAIN;
  if (!CHAINS.includes(text)) throw new InputError(`"${text.slice(0, 20)}" is not a supported chain. Use one of: ${CHAINS.join(", ")}.`);
  return text;
}

export function isAddress(value, chainId = DEFAULT_CHAIN) {
  const text = String(value ?? "").trim();
  return chainId === "solana" ? SOLANA_RX.test(text) : EVM_RX.test(text);
}

// kind: "token" or "wallet", used in the message.
export function address(value, chainId = DEFAULT_CHAIN, kind = "token") {
  const text = String(value ?? "").trim();
  if (!text) throw new InputError(`Enter a ${kind} address.`);
  if (!isAddress(text, chainId)) {
    const hint = chainId === "solana" ? "base58, 32 to 44 characters" : "0x and 40 hex characters";
    const extra = kind === "token" && chainId === "solana" && EVM_RX.test(text) ? " This is an EVM token: pick its chain in the Chain menu." : "";
    throw new InputError(`"${text.slice(0, 50)}" is not a ${chainId} ${kind} address (${hint}).${extra}`);
  }
  return text;
}

function oneOf(value, list, name, fallback) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return fallback;
  if (!list.includes(text)) throw new InputError(`${name} must be one of ${list.join(", ")}.`);
  return text;
}

export function board(query = {}) {
  const limit = query.limit === undefined || query.limit === "" ? DEFAULTS.limit : Number(query.limit);
  if (!Number.isInteger(limit) || limit < PAGE || limit > MAX_TRADERS || limit % PAGE) {
    throw new InputError(`limit must be ${PAGE} to ${MAX_TRADERS} in steps of ${PAGE}.`);
  }
  return {
    time_frame: oneOf(query.time_frame, TIME_FRAMES, "time_frame", DEFAULTS.time_frame),
    sort_by: oneOf(query.sort_by, SORT_BY, "sort_by", DEFAULTS.sort_by),
    sort_type: oneOf(query.sort_type, SORT_TYPES, "sort_type", DEFAULTS.sort_type),
    limit,
  };
}
