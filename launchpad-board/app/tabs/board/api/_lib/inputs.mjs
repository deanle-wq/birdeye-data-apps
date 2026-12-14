// Server-side validation of a launchpad config. The browser twin is ../../inputs.js.
// A config says how the launchpad's token list is found (`list` + its one source field), on which
// chain, and how rows are labelled. Presets in ../../presets/ are configs with page copy added.

export const CHAINS = ["base", "solana", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood", "arc"];
export const VERIFIERS = ["argus"]; // api/_lib/providers/<id>.mjs with verify(addresses): launchpad membership on chain
export const LISTS = ["token_list", "meme_list", "public_list", "addresses"];
export const PROVIDERS = ["otc"]; // api/_lib/providers/<id>.mjs
export const LIMITS = { pages: [1, 10], vol_floor: [0, 1e9], max_tokens: [10, 300], ids: 4, addresses: 100, prefixes: 6, rules: 6 };
export const DEFAULTS = { chain: "solana", pages: 10, vol_floor: 250, max_tokens: 100 };

const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const PREFIX_RX = /^(0x[a-fA-F0-9]{1,40}|[1-9A-HJ-NP-Za-km-z]{1,44})$/;
const LABEL_RX = /^[A-Za-z0-9][A-Za-z0-9 .+\-]{0,23}$/;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const cut = (v, n = 40) => String(v).slice(0, n);
const csv = (value) => String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function chain(value) {
  const id = String(value || DEFAULTS.chain).trim().toLowerCase();
  if (!CHAINS.includes(id)) throw new InputError(`"${cut(id, 20)}" is not a supported chain. Use one of: ${CHAINS.join(", ")}.`);
  return id;
}

export function address(value, chainId, what = "address") {
  const a = String(value || "").trim();
  const ok = chainId === "solana" ? SOLANA_RX.test(a) : EVM_RX.test(a);
  if (!ok) throw new InputError(`"${cut(a, 50)}" is not a valid ${what} for ${chainId}.`);
  return a;
}

function int(value, name, [min, max], fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new InputError(`${name} must be a number from ${min} to ${max}.`);
  return Math.round(n);
}

/** "0xb201:Stablecoin,0xb200:Asset" → [{prefix, label}] */
export function typeRules(value) {
  const rules = csv(value).map((pair) => {
    const [prefix, ...rest] = pair.split(":");
    const label = rest.join(":").trim();
    if (!PREFIX_RX.test(prefix.trim()) || !LABEL_RX.test(label)) throw new InputError(`"${cut(pair)}" is not a type rule. Use prefix:Label, for example 0xb201:Stablecoin.`);
    return { prefix: prefix.trim(), label };
  });
  if (rules.length > LIMITS.rules) throw new InputError(`At most ${LIMITS.rules} type rules.`);
  return rules;
}

/** The whole config from a query object. Throws InputError with a readable message. */
export function config(query = {}) {
  const list = String(query.list || "").trim();
  if (!list) throw new InputError(`Choose how the token list is found: list=${LISTS.join(" | ")}.`);
  if (!LISTS.includes(list)) throw new InputError(`"${cut(list, 20)}" is not a list kind. Use one of: ${LISTS.join(", ")}.`);
  const c = {
    list,
    chain: chain(query.chain),
    max_tokens: int(query.max_tokens, "max_tokens", LIMITS.max_tokens, DEFAULTS.max_tokens),
    type_rules: typeRules(query.type_rules),
    default_type: null,
  };
  if (query.default_type) {
    if (!LABEL_RX.test(String(query.default_type))) throw new InputError("default_type must be a short label (letters, digits, spaces).");
    c.default_type = String(query.default_type);
  }
  if (list === "token_list") {
    c.prefixes = csv(query.prefixes);
    if (c.prefixes.length > LIMITS.prefixes) throw new InputError(`At most ${LIMITS.prefixes} address prefixes.`);
    for (const p of c.prefixes) if (!PREFIX_RX.test(p)) throw new InputError(`"${cut(p)}" is not an address prefix (0x + hex, or base58).`);
    c.pages = int(query.pages, "pages", LIMITS.pages, DEFAULTS.pages);
    c.vol_floor = int(query.vol_floor, "vol_floor", LIMITS.vol_floor, DEFAULTS.vol_floor);
    c.verify = String(query.verify || "").trim() || null;
    if (c.verify && !VERIFIERS.includes(c.verify)) throw new InputError(`"${cut(c.verify, 20)}" is not a known membership check. Use one of: ${VERIFIERS.join(", ")}.`);
    if (c.verify === "argus" && c.chain !== "arc") throw new InputError("The Argus membership check runs on Arc: use chain=arc.");
  } else if (list === "meme_list") {
    c.platform_ids = csv(query.platform_ids).map((id) => address(id, c.chain, "platform id"));
    if (!c.platform_ids.length) throw new InputError("meme_list needs platform_ids: the launchpad's platform account(s) on Birdeye's meme list.");
    if (c.platform_ids.length > LIMITS.ids) throw new InputError(`At most ${LIMITS.ids} platform ids.`);
  } else if (list === "public_list") {
    c.provider = String(query.provider || "").trim();
    if (!PROVIDERS.includes(c.provider)) throw new InputError(`"${cut(c.provider, 20)}" is not a known public list. Use one of: ${PROVIDERS.join(", ")}.`);
    if (c.provider === "otc" && c.chain !== "solana") throw new InputError("The OTC public list is a Solana launchpad: use chain=solana.");
  } else {
    c.addresses = [...new Set(csv(query.addresses).map((a) => address(a, c.chain, "token address")))];
    if (!c.addresses.length) throw new InputError("addresses needs at least one token address (comma-separated).");
    if (c.addresses.length > LIMITS.addresses) throw new InputError(`At most ${LIMITS.addresses} addresses.`);
  }
  return c;
}

/** Stable cache key for a config. */
export const key = (c) => JSON.stringify(c);
