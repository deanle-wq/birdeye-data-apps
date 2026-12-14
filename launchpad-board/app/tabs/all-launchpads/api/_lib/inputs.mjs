// Inputs: a preset id, or a chain plus a range of complete UTC days, from the URL.
//   ?preset=solana                       the preset's saved snapshot (no Birdeye call)
//   ?preset=solana&live=1                the preset's inputs, built live (started by a POST only: api/radar.mjs)
//   ?chain=solana&days=7                 the last 7 complete UTC days, plus today so far
//   ?chain=solana&from=2026-11-20&to=2026-11-26
// Both live forms become one config object that the engine (radar.mjs) reads instead of constants.
// The browser twin is ../../inputs.js.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DAY = 86_400;
// Birdeye's meme list keeps about 30 days of launches, so a range can start at most 30 days back.
export const MEME_LIST_DAYS = 30;
// Chains Birdeye serves that have no launchpad lineup here yet (a lineup is presets/chains/<chain>.json).
export const KNOWN_CHAINS = {
  solana: "Solana", bsc: "BNB Chain", base: "Base", ethereum: "Ethereum", monad: "Monad", arbitrum: "Arbitrum",
  avalanche: "Avalanche", optimism: "Optimism", polygon: "Polygon", sui: "Sui", zksync: "zkSync", robinhood: "Robinhood Chain",
  hyperevm: "HyperEVM", megaeth: "MegaETH", aptos: "Aptos", fogo: "Fogo",
};

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const profiles = new Map();

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "InputError";
    this.status = status;
  }
}

/** Chains with a launchpad lineup (presets/chains/*.json). */
export function supportedChains() {
  return fs.readdirSync(path.join(appRoot, "presets", "chains")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
}

export function chainProfile(chain) {
  if (!profiles.has(chain)) profiles.set(chain, JSON.parse(fs.readFileSync(path.join(appRoot, "presets", "chains", `${chain}.json`), "utf8")));
  return profiles.get(chain);
}

/** The chain of the default preset: used when a live input names no chain. */
export function defaultChain() {
  return readPreset(presetIndex().default).inputs.chain;
}

export function parseChain(value) {
  const chain = String(value ?? "").trim().toLowerCase() || defaultChain();
  if (supportedChains().includes(chain)) return chain;
  const supported = supportedChains().map((c) => KNOWN_CHAINS[c] || c).join(", ");
  if (KNOWN_CHAINS[chain]) {
    throw new InputError(`Launchpad Radar covers ${supported} for now; ${KNOWN_CHAINS[chain]} is not supported yet. A chain needs its own launchpad lineup before it can be counted.`);
  }
  throw new InputError(`"${chain.slice(0, 30)}" is not a chain Launchpad Radar knows. Try ${supportedChains().join(", ")}.`);
}

const ymd = (t) => new Date(t * 1000).toISOString().slice(0, 10);

/** "2026-11-20" → unix seconds of that UTC day's start. */
export function parseDay(value, name) {
  const raw = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new InputError(`${name} must be a date like 2026-11-20 (UTC).`);
  const t = Date.parse(`${raw}T00:00:00Z`);
  if (!Number.isFinite(t) || ymd(t / 1000) !== raw) throw new InputError(`${name} "${raw}" is not a calendar date.`);
  return t / 1000;
}

/** The range of complete UTC days to measure, checked against the meme list's ~30-day window. */
export function parseRange({ days, from, to }, now = Math.floor(Date.now() / 1000)) {
  const today0 = now - (now % DAY);
  const earliest = today0 - MEME_LIST_DAYS * DAY;
  const yesterday = today0 - DAY;
  const hasDays = days !== undefined && days !== null && String(days) !== "";
  if (hasDays && (from || to)) throw new InputError("Use either days or from/to, not both.");
  if (hasDays || (!from && !to)) {
    const n = hasDays ? Number(days) : MEME_LIST_DAYS;
    if (!Number.isInteger(n) || n < 1 || n > MEME_LIST_DAYS) throw new InputError(`days must be a whole number from 1 to ${MEME_LIST_DAYS}.`);
    return { from: today0 - n * DAY, to: yesterday };
  }
  const start = parseDay(from, "from");
  const end = to ? parseDay(to, "to") : yesterday;
  if (end > today0) throw new InputError(`to cannot be after today (${ymd(today0)} UTC).`);
  if (start > yesterday) throw new InputError(`The range needs at least one complete UTC day: from must be ${ymd(yesterday)} or earlier.`);
  if (start > end) throw new InputError("from must be on or before to.");
  if (start < earliest) {
    throw new InputError(`from must be within the last ${MEME_LIST_DAYS} days (${ymd(earliest)} or later): Birdeye's meme list keeps about ${MEME_LIST_DAYS} days of launches.`);
  }
  return { from: start, to: Math.min(end, yesterday) }; // a range that reaches today shows today so far on its own
}

export function presetIndex() {
  return JSON.parse(fs.readFileSync(path.join(appRoot, "presets", "index.json"), "utf8"));
}

export function readPreset(id) {
  if (!presetIndex().presets.includes(id)) throw new InputError(`Unknown preset "${String(id).slice(0, 40)}".`);
  return JSON.parse(fs.readFileSync(path.join(appRoot, "presets", `${id}.json`), "utf8"));
}

export function readSnapshot(preset) {
  if (!preset.snapshot) return null;
  return JSON.parse(fs.readFileSync(path.join(appRoot, preset.snapshot), "utf8"));
}

function liveConfig(chain, range, presetId = null) {
  return {
    mode: "live",
    presetId,
    chain,
    profile: chainProfile(chain),
    from: range.from,
    to: range.to,
    key: `${chain}|${ymd(range.from)}|${ymd(range.to)}`,
  };
}

/** The config a request asks for. ?preset wins; chain/days/from/to make a live one; nothing means the default preset. */
export function fromRequest(query = {}, now = Math.floor(Date.now() / 1000)) {
  const hasLive = ["chain", "days", "from", "to"].some((k) => query[k] !== undefined && query[k] !== "");
  if (query.preset || !hasLive) {
    const preset = readPreset(String(query.preset || presetIndex().default));
    const chain = parseChain(preset.inputs.chain);
    if (query.live === "1" || query.live === "true" || !preset.snapshot) return liveConfig(chain, parseRange(preset.inputs, now), preset.id);
    return { mode: "saved", presetId: preset.id, chain, profile: chainProfile(chain), preset };
  }
  const chain = parseChain(query.chain);
  return liveConfig(chain, parseRange({ days: query.days, from: query.from, to: query.to }, now));
}

/** What the page needs from a chain profile to label and colour the page. */
export function profileForPage(profile) {
  const { chain, label, token_url: tokenUrl, series, copy } = profile;
  return { chain, label, tokenUrl, series, copy };
}

export { ymd };
