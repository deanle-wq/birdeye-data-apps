// Server-side input validation. The browser twin is ../../inputs.js.

// Chains sent as Birdeye's x-chain header. Birdeye's own exit-liquidity endpoint answers on Base only
// (checked 2026-12-04); on other chains the card uses the pool estimate.
export const CHAINS = ["base", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood", "solana"];
export const DEFAULT_CHAIN = "base";
export const MAX_TOKENS = 20; // one call per request: market-data/multiple takes 20 addresses (exit-liquidity/multiple 50, as the source batched)

// "Quality" pair assets: the side of a pool you would actually want to be paid in.
// Base is the source's QUALITY_COUNTERS list; the other chains are starting defaults (override with ?assets=).
export const DEFAULT_ASSETS = {
  base: ["ETH", "WETH", "USDC", "USDBC", "USDT", "DAI", "CBBTC", "CBETH", "EURC"],
  ethereum: ["ETH", "WETH", "USDC", "USDT", "DAI", "WBTC", "CBBTC"],
  bsc: ["BNB", "WBNB", "USDT", "USDC", "BUSD", "FDUSD", "BTCB", "ETH"],
  arbitrum: ["ETH", "WETH", "USDC", "USDC.E", "USDT", "DAI", "WBTC"],
  optimism: ["ETH", "WETH", "USDC", "USDC.E", "USDT", "DAI", "WBTC"],
  polygon: ["POL", "WPOL", "MATIC", "WMATIC", "WETH", "USDC", "USDC.E", "USDT", "DAI", "WBTC"],
  avalanche: ["AVAX", "WAVAX", "USDC", "USDC.E", "USDT", "USDT.E", "DAI.E", "WETH.E", "BTC.B"],
  zksync: ["ETH", "WETH", "USDC", "USDC.E", "USDT"],
  monad: ["MON", "WMON", "USDC", "USDT"],
  robinhood: ["ETH", "WETH", "USDC", "USDT"],
  solana: ["SOL", "WSOL", "USDC", "USDT"],
};

const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ASSET_RX = /^[A-Za-z0-9.$_-]{1,16}$/;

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

const splitList = (value) => String(value || "").split(/[\s,;]+/).map((v) => v.trim()).filter(Boolean);

export function tokens(value, chainId) {
  const list = splitList(value);
  if (!list.length) throw new InputError("Enter at least one token address.");
  const seen = new Set();
  const out = [];
  for (const address of list) {
    const ok = chainId === "solana" ? SOLANA_RX.test(address) : EVM_RX.test(address);
    if (!ok) {
      throw new InputError(chainId === "solana"
        ? `"${address.slice(0, 50)}" is not a Solana token address.`
        : `"${address.slice(0, 50)}" is not a ${chainId} token address (0x followed by 40 hex characters).`);
    }
    const key = chainId === "solana" ? address : address.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(address); }
  }
  if (out.length > MAX_TOKENS) throw new InputError(`Up to ${MAX_TOKENS} tokens per card; you entered ${out.length}.`);
  return out;
}

export function assets(value, chainId) {
  const list = splitList(value).map((a) => a.toUpperCase());
  if (!list.length) return DEFAULT_ASSETS[chainId] || [];
  const bad = list.find((a) => !ASSET_RX.test(a));
  if (bad) throw new InputError(`"${bad.slice(0, 20)}" is not a token symbol.`);
  if (list.length > 30) throw new InputError("Up to 30 pair assets.");
  return [...new Set(list)];
}
