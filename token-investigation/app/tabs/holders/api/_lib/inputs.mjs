// Server-side input validation. The browser twin is ../../inputs.js.

// Chains this app maps. The source tool was Solana-only (x-chain: solana).
// Birdeye's holder list answered "not supported yet" for Ethereum, Base and BSC
// tokens on 2026-12-04; add a chain here (and its address rule) when it does.
export const CHAINS = ["solana"];
export const DEFAULT_CHAIN = "solana";

const ADDRESS_RULES = {
  solana: { rx: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, hint: "base58, 32 to 44 characters" },
};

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
  if (!CHAINS.includes(text)) {
    throw new InputError(`The holder map reads Solana tokens only; the chain chosen is ${text.slice(0, 20)}. Covered: ${CHAINS.join(", ")}.`);
  }
  return text;
}

export function isAddress(value, chainId = DEFAULT_CHAIN) {
  const rule = ADDRESS_RULES[chainId];
  return Boolean(rule) && typeof value === "string" && rule.rx.test(value.trim());
}

export function address(value, chainId = DEFAULT_CHAIN) {
  const text = String(value ?? "").trim();
  if (!text) throw new InputError("Enter a token address.");
  if (!isAddress(text, chainId)) {
    throw new InputError(`"${text.slice(0, 50)}" is not a ${chainId} token address (${ADDRESS_RULES[chainId].hint}).`);
  }
  return text;
}

// ?refresh=1 skips the shared cache (the reload button); anything else uses it.
export function refresh(value) {
  return value === "1" || value === "true";
}

// Holders vs price window: 4D = hourly points, 30D and 90D = daily points (Birdeye's holder chart
// gives at most 100 points per call). The browser twin lists the same values.
export const TRENDS = ["4D", "30D", "90D"];
export const DEFAULT_TREND = "30D";

export function trend(value) {
  const text = String(value ?? "").trim().toUpperCase();
  if (!text) return DEFAULT_TREND;
  if (!TRENDS.includes(text)) throw new InputError(`The holders vs price window must be one of ${TRENDS.join(", ")}.`);
  return text;
}
