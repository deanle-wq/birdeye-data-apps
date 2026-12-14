// Inputs for the live tagger: token addresses, chain, alert window, or a preset from ../presets/.
// Everything is validated here, before any Birdeye call. Mirrors python/inputs.py.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PRESET_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "presets");

// Chains Birdeye serves, by address family. The rules were backtested on Solana pump.fun tokens only.
export const CHAINS = {
  solana: "solana",
  ethereum: "evm", bsc: "evm", base: "evm", arbitrum: "evm", optimism: "evm", polygon: "evm", avalanche: "evm",
};
export const DEFAULTS = { chain: "solana", alertHours: 48 };
export const MAX_TOKENS = 25;
export const MAX_ALERT_HOURS = 720; // the candle window is 30 days

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM = /^0x[0-9a-fA-F]{40}$/;
const shown = (v) => (String(v).length > 60 ? `${String(v).slice(0, 57)}...` : String(v));

export function parseChain(chain = DEFAULTS.chain) {
  const c = String(chain ?? "").trim().toLowerCase();
  if (!CHAINS[c]) throw new InputError(`Unknown chain "${shown(chain)}". Use one of: ${Object.keys(CHAINS).join(", ")}.`);
  return c;
}

export function parseAddress(address, chain = DEFAULTS.chain) {
  const a = String(address ?? "").trim();
  if (!a) throw new InputError("Token address is empty.");
  const ok = CHAINS[chain] === "evm" ? EVM.test(a) : SOLANA.test(a);
  if (!ok) throw new InputError(`"${shown(a)}" is not a valid ${chain === "solana" ? "Solana" : "EVM (0x...)"} token address.`);
  return CHAINS[chain] === "evm" ? a.toLowerCase() : a;
}

export function parseAlertHours(value = DEFAULTS.alertHours) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_ALERT_HOURS) throw new InputError(`Alert window must be a whole number of hours from 1 to ${MAX_ALERT_HOURS}.`);
  return n;
}

export function listPresets() {
  return JSON.parse(fs.readFileSync(path.join(PRESET_DIR, "index.json"), "utf8"));
}

export function loadPreset(id) {
  const index = listPresets();
  const key = id ?? index.default;
  if (!index.presets.includes(key)) throw new InputError(`Unknown preset "${shown(key)}". Presets: ${index.presets.join(", ")}.`);
  return JSON.parse(fs.readFileSync(path.join(PRESET_DIR, `${key}.json`), "utf8"));
}

/**
 * Resolve what to tag. Addresses given directly win over the preset's tokens.
 * @param {object} o
 * @param {string[]} [o.addresses] token addresses
 * @param {string} [o.chain] defaults to the preset's chain, then "solana"
 * @param {string} [o.preset] preset id; the default preset when no address is given
 * @param {number|string} [o.alertHours] phase changes shown, in hours (default 48)
 * @returns {{ preset: string|null, chain: string, alertHours: number, tokens: {address: string, label: string|null}[] }}
 */
export function resolveInputs({ addresses = [], chain, preset, alertHours } = {}) {
  const usePreset = preset != null || addresses.length === 0;
  const p = usePreset ? loadPreset(preset) : null;
  const c = parseChain(chain ?? p?.inputs.chain ?? DEFAULTS.chain);
  const raw = addresses.length ? addresses.map((address) => ({ address, label: null })) : p.inputs.tokens.map((t) => ({ address: t.address, label: t.label ?? null }));
  if (raw.length > MAX_TOKENS) throw new InputError(`Too many tokens (${raw.length}). Tag at most ${MAX_TOKENS} per run.`);
  const seen = new Set();
  const tokens = [];
  for (const t of raw) {
    const address = parseAddress(t.address, c);
    if (seen.has(address)) continue;
    seen.add(address);
    tokens.push({ address, label: t.label });
  }
  return { preset: p?.id ?? null, chain: c, alertHours: parseAlertHours(alertHours ?? p?.inputs.alert_hours ?? DEFAULTS.alertHours), tokens };
}
