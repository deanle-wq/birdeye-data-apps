// Server-side input validation. The browser twin is ../../inputs.js; both parse the same ?wallets= format.

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[0-9a-fA-F]{40}$/;
const FIND_RX = /(?<![0-9A-Za-z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9A-Za-z])/;

export const MAX_WALLETS = 20;
export const EVM_CHAINS = ["bsc", "base", "ethereum"];
export const LIMITS = {
  hours: { min: 1, max: 168, fallback: 48, integer: true, label: "Window (hours)" },
  min_usd: { min: 0, max: 1_000_000, fallback: 50, integer: false, label: "Minimum trade (USD)" },
  min_wallets: { min: 2, max: 20, fallback: 2, integer: true, label: "Minimum wallets" },
};

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const kindOf = (address) => (SOLANA_RX.test(address) ? "solana" : EVM_RX.test(address) ? "evm" : null);

/** "Alice:<address>,<address>" → [{ label, address, kind }]; at least two wallets, at most 20. */
export function walletList(value) {
  const entries = String(value || "").split(/[\n,;]+/).map((e) => e.trim()).filter(Boolean);
  if (!entries.length) throw new InputError("Enter at least two wallet addresses, separated by commas.");
  const wallets = [];
  const seen = new Set();
  for (const entry of entries) {
    const match = entry.match(FIND_RX);
    if (!match) throw new InputError(`"${entry.slice(0, 40)}" has no Solana or 0x wallet address.`);
    const address = match[0];
    if (seen.has(address.toLowerCase())) continue;
    seen.add(address.toLowerCase());
    const label = entry.replace(address, " ").replace(/^[\s:=,|\-–]+|[\s:=,|\-–]+$/g, "").replace(/\s+/g, " ").slice(0, 40);
    wallets.push({ label, address, kind: kindOf(address) });
  }
  if (wallets.length < 2) throw new InputError("Tokens bought together need at least two different wallets.");
  if (wallets.length > MAX_WALLETS) throw new InputError(`Up to ${MAX_WALLETS} wallets per view.`);
  return wallets;
}

export function wallet(value) {
  const address = String(value || "").trim();
  const kind = kindOf(address);
  if (!kind) throw new InputError(address ? `"${address.slice(0, 48)}" is not a Solana or 0x wallet address.` : "Enter a wallet address.");
  return { address, kind };
}

/** A token address on the wallet's chain family. */
export function token(value, kind) {
  const address = String(value || "").trim();
  if (kindOf(address) !== kind) throw new InputError(address ? `"${address.slice(0, 48)}" is not a ${kind === "solana" ? "Solana" : "0x"} token address.` : "Enter a token address.");
  return address;
}

/** The buy's time (unix seconds): within the last 30 days, not in the future. */
export function buyTime(value, now = Math.floor(Date.now() / 1000)) {
  const ts = Number(value);
  if (!Number.isInteger(ts) || ts > now + 60 || ts < now - 30 * 86400) throw new InputError("The buy time must be a unix time in seconds within the last 30 days.");
  return ts;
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
