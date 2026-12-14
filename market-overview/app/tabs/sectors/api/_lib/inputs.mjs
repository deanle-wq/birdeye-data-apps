// Server-side input validation. The browser twin is ../../inputs.js.

// Chains sent as Birdeye's x-chain header. Checked live: solana (list + batch), robinhood (batch).
export const CHAINS = ["solana", "ethereum", "bsc", "base", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood"];
export const DEFAULT_CHAIN = "solana";
export const MAX_TOKENS = 50; // fetched 20 per batch call
export const MAX_TOP = 50;
export const MAX_PROTOCOLS = 10;
// A wider list is a large job (3 Birdeye calls per 20 tokens): a link alone does not start it (see api/sectors.mjs).
export const WIDE_TOKENS = 20;

const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SLUG_RX = /^[a-z0-9][a-z0-9.-]{0,63}$/;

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

export function tokens(value, chainId) {
  const out = [];
  const seen = new Set();
  for (const address of splitList(value)) {
    const ok = chainId === "solana" ? SOLANA_RX.test(address) : EVM_RX.test(address);
    if (!ok) {
      throw new InputError(chainId === "solana"
        ? `"${address.slice(0, 50)}" is not a Solana token address.`
        : `"${address.slice(0, 50)}" is not a ${chainId} token address (0x followed by 40 hex characters).`);
    }
    const key = chainId === "solana" ? address : address.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(address); }
  }
  if (out.length > MAX_TOKENS) throw new InputError(`Up to ${MAX_TOKENS} tokens per board; you entered ${out.length}.`);
  return out;
}

export function top(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TOP) throw new InputError(`Top must be a whole number from 1 to ${MAX_TOP}.`);
  return n;
}

/** DefiLlama protocol slugs for the revenue column (optional). */
export function protocols(value) {
  const out = [];
  for (const slug of splitList(value).map((s) => s.toLowerCase())) {
    if (!SLUG_RX.test(slug)) throw new InputError(`"${slug.slice(0, 40)}" is not a DefiLlama protocol slug (lower-case letters, digits, dots and dashes).`);
    if (!out.includes(slug)) out.push(slug);
  }
  if (out.length > MAX_PROTOCOLS) throw new InputError(`Up to ${MAX_PROTOCOLS} revenue protocols; you entered ${out.length}.`);
  return out;
}

/** The token list: an explicit list, or the top N by 24h volume when no list is given. */
export function board(query = {}) {
  const chainId = chain(query.chain);
  const list = tokens(query.tokens, chainId);
  const n = top(query.top);
  if (!list.length && !n) throw new InputError("Enter token addresses, or a Top N to rank the chain's tokens by 24h volume.");
  return { chain: chainId, tokens: list, top: list.length ? null : n, protocols: protocols(query.protocols) };
}

/** Birdeye calls one read of the board makes: top N is one list call; a list is 3 batch calls per 20 tokens. */
export const callsFor = (b) => (b.top ? 1 : Math.ceil(b.tokens.length / 20) * 3);

/** A list over WIDE_TOKENS tokens: started from the Load button (POST) under the heavy limit. */
export const isWide = (b) => !b.top && b.tokens.length > WIDE_TOKENS;
