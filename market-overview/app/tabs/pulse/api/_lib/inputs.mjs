// Server-side input validation for the API routes. The browser twin is ../../inputs.js.

// Chain menu, Solana first. Every card is Solana only on Birdeye today: the Blockchain Data API and Market Metrics
// answered "Chain base is not supported yet. Supported chains: solana" (checked 2026-12-07), and the heartbeat and
// supply feed read a Solana RPC. Add a chain to SUPPORTED_CHAINS when Birdeye serves it.
export const CHAINS = ["solana", "ethereum", "bsc", "base", "robinhood"];
export const SUPPORTED_CHAINS = ["solana"];
export const DEFAULT_CHAIN = "solana";

// The modules of the source Dashboard, each one a card (?cards= picks any of them).
export const CARDS = ["heartbeat", "market", "transaction", "account", "account-batch", "inventory", "token", "metadata-batch"];
export const BIRDEYE_CARDS = CARDS.filter((c) => c !== "heartbeat");

export const DEFAULT_DAYS = 30; // source fetch_market_history(days=30)
export const MAX_DAYS = 60; // 10 buckets per call: 6 calls at most
export const MAX_ACCOUNTS = 40; // source related_addresses[:40] (the endpoint takes 100)
export const MAX_MINTS = 100; // source mints[:100]
export const MAX_SUPPLY_MINTS = 10;

const ADDRESS_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE_RX = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const splitList = (value) => (Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/)).map((v) => String(v).trim()).filter(Boolean);

export function chain(value) {
  const id = String(value || DEFAULT_CHAIN).trim().toLowerCase();
  if (!CHAINS.includes(id)) throw new InputError(`"${id.slice(0, 20)}" is not a supported chain. Use one of: ${CHAINS.join(", ")}.`);
  return id;
}

/** The cards answer on SUPPORTED_CHAINS only; the message says why. */
export function servedChain(id) {
  if (!SUPPORTED_CHAINS.includes(id)) {
    throw new InputError(`Birdeye serves these cards on ${SUPPORTED_CHAINS.join(", ")} only: the Blockchain Data API and Market Metrics answer "Chain ${id} is not supported yet". Pick Solana.`);
  }
  return id;
}

export function cards(value) {
  const list = splitList(value).map((c) => c.toLowerCase());
  if (!list.length) return [...CARDS];
  const bad = list.find((c) => !CARDS.includes(c));
  if (bad) throw new InputError(`"${bad.slice(0, 20)}" is not a card. Use: ${CARDS.join(", ")}.`);
  return CARDS.filter((c) => list.includes(c));
}

export function address(value, label) {
  const a = String(value || "").trim();
  if (!a) throw new InputError(`Enter a Solana address for the ${label}.`);
  if (!ADDRESS_RX.test(a)) throw new InputError(`"${a.slice(0, 50)}" is not a Solana address (${label}).`);
  return a;
}

export const optionalAddress = (value, label) => (String(value || "").trim() ? address(value, label) : null);

export function signature(value) {
  const s = String(value || "").trim();
  if (!s) throw new InputError("Enter a Solana transaction signature.");
  if (!SIGNATURE_RX.test(s)) throw new InputError(`"${s.slice(0, 50)}" is not a Solana transaction signature.`);
  return s;
}

export function days(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_DAYS;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 2 || n > MAX_DAYS) throw new InputError(`Days must be a whole number from 2 to ${MAX_DAYS}.`);
  return n;
}

export function mints(value, max = MAX_SUPPLY_MINTS) {
  const out = [];
  for (const m of splitList(value)) {
    if (!ADDRESS_RX.test(m)) throw new InputError(`"${m.slice(0, 50)}" is not a Solana mint address.`);
    if (!out.includes(m)) out.push(m);
  }
  if (out.length > max) throw new InputError(`Up to ${max} mints; you entered ${out.length}.`);
  return out;
}

/** Everything /api/pulse needs, validated. Only the inputs the requested cards use are required. */
export function pulse(query = {}) {
  const chainId = chain(query.chain);
  const list = cards(query.cards).filter((c) => c !== "heartbeat");
  if (!list.length) throw new InputError("Pick at least one Birdeye card (the heartbeat has its own route).");
  servedChain(chainId);
  const needsTx = list.some((c) => ["transaction", "account-batch", "metadata-batch"].includes(c)) || (list.includes("inventory") && !String(query.owner || "").trim());
  return {
    chain: chainId,
    cards: list,
    signature: needsTx ? signature(query.signature) : null,
    account: list.includes("account") || list.includes("account-batch") ? address(query.account, "featured account") : optionalAddress(query.account, "featured account"),
    token: list.includes("token") || list.includes("metadata-batch") ? address(query.token, "featured token") : optionalAddress(query.token, "featured token"),
    owner: optionalAddress(query.owner, "owner"),
    days: days(query.days),
  };
}
