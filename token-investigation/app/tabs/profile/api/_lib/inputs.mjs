// Server-side input validation. The browser twin is ../../inputs.js.

// Birdeye `x-chain` values this tab accepts. The source tool was Solana-only.
export const CHAINS = ["solana", "ethereum", "base", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "robinhood"];
export const DEFAULT_CHAIN = "solana";

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[a-fA-F0-9]{40}$/;

// Price chart ranges: candle size and look-back, as in the source (dashboard.html:699-704).
export const RANGES = {
  "1D": { type: "15m", seconds: 86_400 },
  "7D": { type: "1H", seconds: 7 * 86_400 },
  "30D": { type: "4H", seconds: 30 * 86_400 },
  "1Y": { type: "1D", seconds: 365 * 86_400 },
};
export const DEFAULT_RANGE = "7D";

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

export function address(value, chainId = DEFAULT_CHAIN) {
  const text = String(value ?? "").trim();
  if (!text) throw new InputError("Enter a token address.");
  if (!isAddress(text, chainId)) {
    const hint = chainId === "solana" ? "base58, 32 to 44 characters" : "0x and 40 hex characters";
    const extra = chainId === "solana" && EVM_RX.test(text) ? " This is an EVM token: pick its chain in the Chain menu." : "";
    throw new InputError(`"${text.slice(0, 50)}" is not a ${chainId} token address (${hint}).${extra}`);
  }
  return text;
}

export function range(value) {
  const text = String(value ?? "").trim().toUpperCase();
  if (!text) return DEFAULT_RANGE;
  if (!RANGES[text]) throw new InputError(`Range must be one of ${Object.keys(RANGES).join(", ")}.`);
  return text;
}
