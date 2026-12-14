// Server-side input validation. The browser twin is ../../inputs.js.

// Birdeye's trade list covers all of these. Holder checks: Solana through Birdeye,
// EVM chains through the optional RPC provider (providers/evm-rpc.mjs).
export const CHAINS = ["solana", "bsc", "base", "ethereum"];
export const DEFAULT_CHAIN = "solana";
export const MODES = ["minutes", "wallets"];
export const DEFAULT_MODE = "minutes";
export const LIMITS = {
  minutes: { min: 1, max: 60, default: 5, label: "minutes" },
  wallets: { min: 1, max: 100, default: 20, label: "wallets" },
};

const SOLANA = { rx: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, hint: "base58, 32 to 44 characters" };
const EVM = { rx: /^0x[0-9a-fA-F]{40}$/, hint: "0x and 40 hex characters" };
const ADDRESS_RULES = { solana: SOLANA, bsc: EVM, base: EVM, ethereum: EVM };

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
  if (!CHAINS.includes(text)) throw new InputError(`"${text.slice(0, 20)}" is not a chain this tab covers: ${CHAINS.join(", ")}.`);
  return text;
}

export function address(value, chainId = DEFAULT_CHAIN) {
  const text = String(value ?? "").trim();
  if (!text) throw new InputError("Enter a token address.");
  const rule = ADDRESS_RULES[chainId];
  if (!rule.rx.test(text)) throw new InputError(`"${text.slice(0, 50)}" is not a ${chainId} token address (${rule.hint}).${chainId === "solana" && EVM.rx.test(text) ? " For an 0x token, pick its chain in the Chain menu." : chainId !== "solana" && SOLANA.rx.test(text) ? " For a Solana token, pick solana in the Chain menu." : ""}`);
  return chainId === "solana" ? text : text.toLowerCase();
}

export function mode(value) {
  const text = String(value ?? "").trim().toLowerCase();
  if (!text) return DEFAULT_MODE;
  if (!MODES.includes(text)) throw new InputError(`Mode must be "minutes" (first N minutes) or "wallets" (first N wallets).`);
  return text;
}

export function n(value, modeId = DEFAULT_MODE) {
  const limit = LIMITS[modeId];
  if (value === undefined || value === null || String(value).trim() === "") return limit.default;
  const number = Number(value);
  if (!Number.isInteger(number) || number < limit.min || number > limit.max) {
    throw new InputError(`N must be a whole number of ${limit.label} from ${limit.min} to ${limit.max}.`);
  }
  return number;
}

// Optional start of the window: unix seconds or an ISO date. Without it the window starts
// at the token's creation (Birdeye token_creation_info).
export function from(value, now = Date.now()) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const seconds = /^\d{9,11}$/.test(text) ? Number(text) : Math.floor(Date.parse(text) / 1000);
  if (!Number.isFinite(seconds) || seconds < 1_420_070_400 || seconds > now / 1000) {
    throw new InputError(`"${text.slice(0, 30)}" is not a start time (unix seconds or an ISO date, in the past).`);
  }
  return seconds;
}

// ?refresh=1 skips the shared cache; anything else uses it.
export function refresh(value) {
  return value === "1" || value === "true";
}
