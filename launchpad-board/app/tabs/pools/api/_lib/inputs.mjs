// Server-side input validation. The browser twin is ../../inputs.js.

// Chains sent as Birdeye's x-chain header. Pools and candles were checked on base, solana, ethereum and bsc.
export const CHAINS = ["base", "solana", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood"];
export const DEFAULT_CHAIN = "base";

const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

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

export function token(value, chainId) {
  const address = String(value || "").trim();
  if (!address) throw new InputError("Enter a token address.");
  if (chainId === "solana") {
    if (!SOLANA_RX.test(address)) throw new InputError(`"${address.slice(0, 50)}" is not a Solana token address.`);
  } else if (!EVM_RX.test(address)) {
    throw new InputError(`"${address.slice(0, 50)}" is not a ${chainId} token address (0x followed by 40 hex characters).`);
  }
  return address;
}
