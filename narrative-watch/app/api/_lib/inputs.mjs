// Inputs: a preset id, or keywords + start date + baseline + chains from the URL.
// Both become one config object that the engine (narrative.mjs) reads instead of constants.
// The browser twin is ../../inputs.js.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DAY = 86_400;
// A new narrative is counted live from Birdeye's meme list (about 45,000 Solana launches a day).
// A week is the most a live census catches up on in reasonable time (20 to 30 minutes). Older narratives need a saved registry (scripts/build-registry.mjs).
export const MAX_LIVE_DAYS = 7;
export const MAX_BASELINE_DAYS = 2;
export const CHAINS = ["solana", "bsc"];
const MAX_KEYWORDS = 8;

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "binance hack" → /binance\s*hack/i, so spacing and letter case do not matter. */
export function wordsPattern(words) {
  return words.map((w) => escapeRe(w.trim().toLowerCase()).replace(/\s+/g, "\\s*")).join("|");
}
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "theme";

function compileTheme(t) {
  const pattern = t.pattern || wordsPattern(t.words);
  return { id: t.id, label: t.label, words: t.words, re: new RegExp(pattern, "i") };
}

export function parseTime(value, name) {
  const raw = String(value ?? "").trim();
  if (!raw) throw new InputError(`${name} is required (ISO date like 2026-12-01T23:00:00Z, or unix seconds).`);
  const unix = /^\d{9,11}$/.test(raw) ? Number(raw) : Math.floor(Date.parse(raw.length === 10 ? `${raw}T00:00:00Z` : raw) / 1000);
  if (!Number.isFinite(unix)) throw new InputError(`${name} "${raw.slice(0, 40)}" is not a date.`);
  return unix;
}

/** Engine config from preset-shaped inputs. */
export function toConfig({ id, inputs, copy = {}, registry = null }) {
  const start = parseTime(inputs.start, "start");
  const end = inputs.end ? parseTime(inputs.end, "end") : null;
  const baselineDays = Number(inputs.baseline_days ?? 2);
  const chains = CHAINS.filter((c) => (inputs.chains || CHAINS).includes(c));
  const themes = inputs.themes.map(compileTheme);
  const searchKeywords = inputs.search_keywords || inputs.themes.flatMap((t) => t.words);
  const fingerprint = JSON.stringify({ start, end, baselineDays, chains, themes: themes.map((t) => [t.id, t.re.source]) });
  return {
    id,
    key: crypto.createHash("sha1").update(fingerprint).digest("hex").slice(0, 12),
    start,
    end,
    baselineDays,
    baselineStart: start - baselineDays * DAY,
    chains,
    themes,
    searchKeywords,
    copy,
    registryFile: registry ? path.join(appRoot, registry) : null,
  };
}

/** Config from URL parameters: ?keywords=a,b&start=…&baseline_days=2&chains=solana,bsc&title=…&event=… */
export function fromQuery(query, now = Math.floor(Date.now() / 1000)) {
  const keywords = String(query.keywords || "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  if (!keywords.length) throw new InputError("Add at least one keyword, for example ?keywords=safu,lazarus.");
  if (keywords.length > MAX_KEYWORDS) throw new InputError(`Use at most ${MAX_KEYWORDS} keywords.`);
  for (const k of keywords) {
    if (k.length < 2 || k.length > 40 || !/[\p{L}\p{N}]/u.test(k)) throw new InputError(`Keyword "${k.slice(0, 40)}" must be 2 to 40 characters with a letter or digit.`);
  }
  const start = parseTime(query.start, "start");
  if (start > now) throw new InputError("start is in the future.");
  if (start < now - MAX_LIVE_DAYS * DAY) {
    throw new InputError(`start must be within the last ${MAX_LIVE_DAYS} days for a live count. Older narratives need a saved registry (see README).`);
  }
  const baselineDays = query.baseline_days === undefined || query.baseline_days === "" ? 2 : Number(query.baseline_days);
  if (!Number.isInteger(baselineDays) || baselineDays < 0 || baselineDays > MAX_BASELINE_DAYS) {
    throw new InputError(`baseline_days must be 0, 1 or ${MAX_BASELINE_DAYS}.`);
  }
  const chains = query.chains ? String(query.chains).split(",").map((c) => c.trim().toLowerCase()) : CHAINS;
  if (!chains.length || chains.some((c) => !CHAINS.includes(c))) throw new InputError("chains must be solana, bsc or both.");
  const used = new Set();
  const themes = keywords.map((k) => {
    let id = slug(k);
    while (used.has(id)) id += "-2";
    used.add(id);
    return { id, label: k, words: [k] };
  });
  const title = String(query.title || "").trim().slice(0, 60);
  const event = String(query.event || "").trim().slice(0, 60);
  return toConfig({
    id: "custom",
    inputs: { themes, start, baseline_days: baselineDays, chains },
    copy: genericCopy(keywords, { title, event }),
  });
}

/** Page copy for an input that has no preset. */
export function genericCopy(keywords, { title = "", event = "" } = {}) {
  const list = keywords.length > 1 ? `${keywords.slice(0, -1).join(", ")} or ${keywords.at(-1)}` : keywords[0];
  return {
    title: title || "Narrative Watch",
    headline: `How many new tokens are named ${list}?`,
    topic: "matching tokens",
    topic_one: "matching token",
    event: event || "the start",
    event_long: event || "the start time",
    marker: event ? event.replace(/^the\s+/i, "") : "Start",
    disclaimer: "A token's name says nothing about who made it or why.",
  };
}

export function presetIds() {
  return JSON.parse(fs.readFileSync(path.join(appRoot, "presets", "index.json"), "utf8")).presets;
}

export function fromPreset(id) {
  if (!presetIds().includes(id)) throw new InputError(`Unknown preset "${String(id).slice(0, 40)}".`);
  const preset = JSON.parse(fs.readFileSync(path.join(appRoot, "presets", `${id}.json`), "utf8"));
  return toConfig({ id, inputs: preset.inputs, copy: preset.copy, registry: preset.registry });
}

/** The config a request asks for: ?preset=… wins; keywords make a custom one; nothing means the default preset. */
export function fromRequest(query = {}) {
  if (query.preset) return fromPreset(String(query.preset));
  if (query.keywords) return fromQuery(query);
  const index = JSON.parse(fs.readFileSync(path.join(appRoot, "presets", "index.json"), "utf8"));
  return fromPreset(index.default);
}
