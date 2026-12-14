// Inputs: a preset id, or a quote token address (+ optional theme rules, search words, dates) from the URL.
// Both become one config object that the engine (pairwatch.mjs) reads instead of constants.
// The browser twin is ../../inputs.js.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CHAINS = ["solana"];
const ADDRESS_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_THEMES = 8;
const MAX_WORDS = 12;
const MAX_SEARCH = 10;
const MAX_BASELINES = 3;
const DAY = 86_400;

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

const clip = (v, n = 40) => String(v ?? "").trim().slice(0, n);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "theme";

/** "frog king" → frog\s*king, so spacing and letter case do not matter. */
export function wordsPattern(words) {
  return words.map((w) => escapeRe(w.trim().toLowerCase()).replace(/\s+/g, "\\s*")).join("|");
}

export function address(value, name = "quote") {
  const a = String(value ?? "").trim();
  if (!a) throw new InputError(`Add a ${name} token address, for example ?quote=<Solana token address>, or pick a preset.`);
  if (!ADDRESS_RX.test(a)) throw new InputError(`"${clip(a, 60)}" is not a Solana token address (32 to 44 base58 characters).`);
  return a;
}

export function chain(value) {
  const c = String(value || "solana").trim().toLowerCase();
  if (!CHAINS.includes(c)) throw new InputError(`chain must be ${CHAINS.join(" or ")}: the census reads Solana launchpad markets.`);
  return c;
}

export function parseTime(value, name) {
  const raw = String(value ?? "").trim();
  if (!raw) throw new InputError(`${name} needs a date (ISO, like 2026-11-18T11:00:00Z, or unix seconds).`);
  const unix = /^\d{9,11}$/.test(raw) ? Number(raw) : Math.floor(Date.parse(raw.length === 10 ? `${raw}T00:00:00Z` : raw) / 1000);
  if (!Number.isFinite(unix)) throw new InputError(`${name} "${clip(raw)}" is not a date.`);
  return unix;
}

const dayLabel = (unix) => new Date(unix * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

function compileTheme(t) {
  const words = (t.words || []).map((w) => String(w).trim()).filter(Boolean);
  const pattern = t.pattern || wordsPattern(words);
  let re;
  try {
    re = new RegExp(pattern, "i");
  } catch {
    throw new InputError(`Theme "${clip(t.label)}" has a rule that is not a valid pattern.`);
  }
  return { id: t.id, label: t.label, note: t.note || (words.length ? `Name or ticker contains ${words.join(", ")}.` : ""), re };
}

/** Engine config from preset-shaped inputs (presets/<id>.json "inputs" + "copy"). */
export function toConfig({ id, inputs, copy = {} }) {
  const quote = address(inputs.quote);
  const ch = chain(inputs.chain);
  const themes = (inputs.themes || []).map(compileTheme);
  const ids = new Set(themes.map((t) => t.id));
  const matchOrder = (inputs.match_order || themes.map((t) => t.id)).filter((x) => ids.has(x));
  const searchThemes = (inputs.search_themes || themes.map((t) => t.id)).filter((x) => ids.has(x));
  const milestone = inputs.milestone ? { at: parseTime(inputs.milestone.at, "milestone"), label: clip(inputs.milestone.label, 80) || "the milestone" } : null;
  const events = (inputs.events || []).map((e) => ({ at: parseTime(e.at, "event"), label: clip(e.label, 60), scale: e.scale || "both" }));
  const baselines = (inputs.baselines || []).map((b, i) => {
    const at = parseTime(b.at, "baseline");
    return { id: b.id || `b${i + 1}`, at, label: clip(b.label, 60) || `Since ${dayLabel(at)} UTC`, short: clip(b.short, 80) || `${dayLabel(at)} UTC` };
  });
  const cfg = {
    id,
    quote,
    chain: ch,
    themes,
    matchOrder,
    quoteSideOnly: inputs.quote_side_only === true,
    otherLabel: inputs.other_label || null,
    otherNote: inputs.other_note || null,
    familyAliases: inputs.family_aliases || {},
    search: { keywords: inputs.search_keywords || [], themes: searchThemes },
    since: inputs.since ? parseTime(inputs.since, "since") : null,
    milestone,
    events,
    baselines,
    copy: {
      title: copy.title || "Pair Watch",
      headline_pre: copy.headline_pre || "Every coin paired with",
      headline: copy.headline || null,
      about: copy.about || "",
      themes_note: copy.themes_note || "",
      disclaimer: copy.disclaimer || "A coin's name says nothing about who made it or why. Not financial advice.",
    },
  };
  // the census (registry) depends on the quote token only; the build also on every rule and date
  cfg.registryKey = `${ch}:${quote}`;
  const fingerprint = JSON.stringify({
    quote, ch, side: cfg.quoteSideOnly, themes: themes.map((t) => [t.id, t.label, t.re.source]), matchOrder, otherLabel: cfg.otherLabel, aliases: cfg.familyAliases,
    search: cfg.search, since: cfg.since, milestone, events, baselines,
  });
  cfg.key = crypto.createHash("sha1").update(fingerprint).digest("hex").slice(0, 12);
  return cfg;
}

/** "Frogs=pepe|frog;Dogs=dog|inu" → theme list. */
export function parseThemes(raw) {
  const parts = String(raw || "").split(";").map((p) => p.trim()).filter(Boolean);
  if (parts.length > MAX_THEMES) throw new InputError(`Use at most ${MAX_THEMES} themes.`);
  const used = new Set();
  return parts.map((part) => {
    const eq = part.indexOf("=");
    const label = (eq > 0 ? part.slice(0, eq) : part).trim();
    const words = (eq > 0 ? part.slice(eq + 1) : part).split("|").map((w) => w.trim()).filter(Boolean);
    if (!label || label.length > 40) throw new InputError(`Theme name "${clip(label)}" must be 1 to 40 characters.`);
    if (!words.length || words.length > MAX_WORDS) throw new InputError(`Theme "${label}" needs 1 to ${MAX_WORDS} words, for example Frogs=pepe|frog.`);
    for (const w of words) {
      if (w.length < 2 || w.length > 40 || !/[\p{L}\p{N}]/u.test(w)) throw new InputError(`Word "${clip(w)}" in theme "${label}" must be 2 to 40 characters with a letter or digit.`);
    }
    let id = slug(label);
    if (id === "all" || id === "other") id = `${id}-theme`;
    while (used.has(id)) id += "-2";
    used.add(id);
    return { id, label, words };
  });
}

/** "2026-11-18T23:29:00Z|IPO priced;2026-11-19T14:30:00Z|Nasdaq open" → [{ at, label }]. */
function parseMoments(raw, name, max) {
  const parts = String(raw || "").split(";").map((p) => p.trim()).filter(Boolean);
  if (parts.length > max) throw new InputError(`Use at most ${max} ${name} dates.`);
  return parts.map((part) => {
    const [at, ...label] = part.split("|");
    parseTime(at, name);
    return { at: at.trim(), label: label.join("|").trim() };
  });
}

/** Config from URL parameters: ?quote=…&chain=solana&themes=…&search=…&since=…&milestone=…&baselines=…&sides=quote|both&title=… */
export function fromQuery(query, now = Math.floor(Date.now() / 1000)) {
  const quote = address(query.quote);
  const themes = parseThemes(query.themes);
  const search = String(query.search || "").split(",").map((k) => k.trim()).filter(Boolean);
  if (search.length > MAX_SEARCH) throw new InputError(`Use at most ${MAX_SEARCH} search words.`);
  for (const k of search) if (k.length < 2 || k.length > 40) throw new InputError(`Search word "${clip(k)}" must be 2 to 40 characters.`);
  if (search.length && !themes.length) throw new InputError("Search words need at least one theme: a search hit is kept only when its name matches a theme.");
  const since = query.since ? parseTime(query.since, "since") : null;
  if (since !== null && (since > now || since < now - 365 * DAY)) throw new InputError("since must be within the last 365 days.");
  const [milestone = null] = query.milestone ? parseMoments(query.milestone, "milestone", 1) : [];
  const baselines = query.baselines ? parseMoments(query.baselines, "baseline", MAX_BASELINES) : [];
  for (const b of baselines) if (parseTime(b.at, "baseline") > now + 30 * DAY) throw new InputError("A baseline must be at most 30 days ahead.");
  const title = clip(query.title, 60);
  const sides = String(query.sides || "both").toLowerCase();
  if (!["both", "quote"].includes(sides)) throw new InputError("sides must be both (every pool holding the token) or quote (only pools priced in it).");
  return toConfig({
    id: "custom",
    inputs: {
      quote,
      chain: query.chain,
      themes,
      search_keywords: search,
      since: since ?? undefined,
      milestone: milestone && { at: milestone.at, label: milestone.label || "the milestone" },
      events: milestone ? [{ at: milestone.at, label: milestone.label || "Milestone" }] : [],
      baselines,
      quote_side_only: sides === "quote",
    },
    copy: { title: title || "Pair Watch" },
  });
}

export function presetIds() {
  return JSON.parse(fs.readFileSync(path.join(appRoot, "presets", "index.json"), "utf8")).presets;
}

export function readPreset(id) {
  if (!presetIds().includes(id)) throw new InputError(`Unknown preset "${clip(id)}".`);
  return JSON.parse(fs.readFileSync(path.join(appRoot, "presets", `${id}.json`), "utf8"));
}

export function fromPreset(id) {
  const preset = readPreset(id);
  return toConfig({ id, inputs: preset.inputs, copy: preset.copy });
}

/** The config a request asks for: ?preset=… wins; ?quote=… makes a custom one; nothing means the default preset. */
export function fromRequest(query = {}) {
  if (query.preset) return fromPreset(String(query.preset));
  if (query.quote !== undefined) return fromQuery(query);
  const index = JSON.parse(fs.readFileSync(path.join(appRoot, "presets", "index.json"), "utf8"));
  return fromPreset(index.default);
}
