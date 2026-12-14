// Server-side input validation. The browser twin is ../../inputs.js (which also parses wallet lists).

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[0-9a-fA-F]{40}$/;

// 0x wallets are read on one EVM chain per view (the FOMO cohort traded mostly on BNB Chain).
export const EVM_CHAINS = ["bsc", "base", "ethereum"];
export const LIMITS = {
  hours: { min: 1, max: 168, fallback: 24, integer: true, label: "Window (hours)" },
  min_usd: { min: 0, max: 1_000_000, fallback: 10, integer: false, label: "Minimum buy (USD)" },
  per_wallet: { min: 1, max: 20, fallback: 6, integer: true, label: "Tokens per wallet" },
};

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

/** One wallet address: a Solana address, or an 0x address read on `evm_chain`. */
export function wallet(value) {
  const address = String(value || "").trim();
  if (!address) throw new InputError("Enter a wallet address: a Solana address, or an 0x address for EVM chains.");
  if (SOLANA_RX.test(address)) return { address, kind: "solana" };
  if (EVM_RX.test(address)) return { address, kind: "evm" };
  throw new InputError(`"${address.slice(0, 48)}" is not a Solana or 0x wallet address.`);
}

export function evmChain(value) {
  const name = String(value || "bsc").trim().toLowerCase();
  if (!EVM_CHAINS.includes(name)) throw new InputError(`EVM chain must be one of: ${EVM_CHAINS.join(", ")}.`);
  return name;
}

export function number(name, value) {
  const rule = LIMITS[name];
  if (value === undefined || value === null || value === "") return rule.fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < rule.min || n > rule.max || (rule.integer && !Number.isInteger(n))) {
    throw new InputError(`${rule.label} must be ${rule.integer ? "a whole number" : "a number"} from ${rule.min} to ${rule.max}.`);
  }
  return n;
}
