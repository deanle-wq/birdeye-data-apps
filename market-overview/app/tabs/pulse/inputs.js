// Page inputs: the preset named by ?preset= (or the default), overridden by any URL parameter, then validated.
//   ?preset=solana  ?chain=solana  ?cards=heartbeat,market,…  ?signature=  ?account=  ?token=  ?owner=  ?days=30
// The server repeats the same validation in api/_lib/inputs.mjs.

// Every card is Solana only on Birdeye today (see api/_lib/inputs.mjs SUPPORTED_CHAINS).
export const CHAINS = ["solana", "ethereum", "bsc", "base", "robinhood"];
export const SUPPORTED_CHAINS = ["solana"];
export const DEFAULT_CHAIN = "solana";
export const CARDS = ["heartbeat", "market", "transaction", "account", "account-batch", "inventory", "token", "metadata-batch"];
export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 60;

const ADDRESS_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE_RX = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const KEYS = ["chain", "cards", "signature", "account", "token", "owner", "days"];
const splitList = (value) => (Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/)).map((v) => String(v).trim()).filter(Boolean);

function chain(value) {
  const id = String(value || DEFAULT_CHAIN).trim().toLowerCase();
  if (!CHAINS.includes(id)) throw new Error(`"${id.slice(0, 20)}" is not a supported chain. Use one of: ${CHAINS.join(", ")}.`);
  return id;
}

function cards(value) {
  const list = splitList(value).map((c) => c.toLowerCase());
  if (!list.length) return [...CARDS];
  const bad = list.find((c) => !CARDS.includes(c));
  if (bad) throw new Error(`"${bad.slice(0, 20)}" is not a card. Use: ${CARDS.join(", ")}.`);
  return CARDS.filter((c) => list.includes(c));
}

function address(value, label) {
  const a = String(value || "").trim();
  if (!ADDRESS_RX.test(a)) throw new Error(`"${a.slice(0, 50)}" is not a Solana address (${label}).`);
  return a;
}

function signature(value) {
  const s = String(value || "").trim();
  if (!SIGNATURE_RX.test(s)) throw new Error(`"${s.slice(0, 50)}" is not a Solana transaction signature.`);
  return s;
}

function days(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_DAYS;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 2 || n > MAX_DAYS) throw new Error(`Days must be a whole number from 2 to ${MAX_DAYS}.`);
  return n;
}

export async function loadPresets() {
  const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
  const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
  return { defaultId: index.default, presets };
}

/** { config, error }: the config always has every field (defaults when a value is invalid). */
export function resolve(params, presets, defaultId) {
  const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
  const p = preset.inputs;
  const custom = KEYS.some((k) => params.has(k));
  const raw = {
    chain: params.get("chain") ?? p.chain,
    cards: params.get("cards") ?? p.cards.join(","),
    signature: params.get("signature") ?? p.signature,
    account: params.get("account") ?? p.account,
    token: params.get("token") ?? p.token,
    owner: params.get("owner") ?? p.owner,
    days: params.get("days") ?? String(p.days),
  };
  const config = {
    chain: DEFAULT_CHAIN,
    cards: [...CARDS],
    signature: raw.signature,
    account: raw.account,
    token: raw.token,
    owner: raw.owner,
    days: DEFAULT_DAYS,
    presetId: custom ? null : preset.id,
    display: custom ? {} : preset.display || {},
  };
  try {
    config.chain = chain(raw.chain);
    config.cards = cards(raw.cards);
    config.days = days(raw.days);
    if (raw.signature) config.signature = signature(raw.signature);
    if (raw.account) config.account = address(raw.account, "featured account");
    if (raw.token) config.token = address(raw.token, "featured token");
    if (raw.owner) config.owner = address(raw.owner, "owner");
    return { config, error: null };
  } catch (error) {
    return { config, error: error instanceof Error ? error.message : "Invalid input." };
  }
}
