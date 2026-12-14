"use strict";
// Reads the inputs of both views from the URL or a preset and validates them (the server checks again).
//   ?preset=<id>                     one of presets/index.json (its view and inputs)
//   ?view=tag|feed                   which view; inferred from the other parameters when missing
// Tag a token:  ?tokens=<addr>,<addr>&chain=solana&hours=48
// Alert feed:   ?chain=solana&min_mcap=100K&max_mcap=50M&min_liquidity=10K&hours=48
const Inputs = (() => {
  const CHAINS = ["solana", "ethereum", "bsc", "base", "arbitrum", "optimism", "polygon", "avalanche"];
  const MAX_TOKENS = 10; // per run (the server's cap, api/_lib/inputs.mjs)
  const MAX_HOURS = 720;
  const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const EVM = /^0x[0-9a-fA-F]{40}$/;
  const FEED_KEYS = ["min_mcap", "max_mcap", "min_liquidity"];
  const DEFAULTS = {
    tag: { chain: "solana", tokens: [], hours: 48 },
    feed: { chain: "solana", min_mcap: 100e3, max_mcap: 50e6, min_liquidity: 10e3, hours: 48 },
  };
  const shown = (v) => (String(v).length > 40 ? `${String(v).slice(0, 37)}...` : String(v));
  const SUFFIX = { k: 1e3, m: 1e6, b: 1e9 };
  const bucket = (v) => (v > 0 ? Number(v.toPrecision(2)) : 0); // 2 significant figures, as the server

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  const splitTokens = (text) => String(text ?? "").split(/[\s,]+/).filter(Boolean);

  function usd(value, name) {
    if (typeof value === "number") return value;
    const text = String(value ?? "").trim().replace(/^\$/, "").replace(/[,_]/g, "");
    const m = text.match(/^(\d+(?:\.\d+)?|\.\d+)\s*([kmbKMB])?$/);
    if (!m) throw new Error(`${name} "${shown(value)}" is not a dollar amount. Use a number such as 100000, 100K or 1.5M.`);
    return Number(m[1]) * (m[2] ? SUFFIX[m[2].toLowerCase()] : 1);
  }

  /** Throws an Error with a readable message, or returns clean inputs for the view. */
  function validate(view, raw) {
    const blank = (v) => v === undefined || v === null || String(v).trim() === "";
    raw = { ...raw };
    for (const [k, v] of Object.entries(DEFAULTS[view])) if (blank(raw[k])) raw[k] = v;
    const chain = String(raw.chain).trim().toLowerCase();
    if (!CHAINS.includes(chain)) throw new Error(`Unknown chain "${shown(raw.chain)}". Use one of: ${CHAINS.join(", ")}.`);
    const hours = Number(String(raw.hours).trim());
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) throw new Error(`Alert window must be a whole number of hours from 1 to ${MAX_HOURS}.`);
    if (view === "tag") {
      const tokens = (raw.tokens || []).map((t) => (typeof t === "string" ? { address: t, label: null } : t));
      if (!tokens.length) throw new Error("Enter at least one token address.");
      if (tokens.length > MAX_TOKENS) throw new Error(`Too many tokens (${tokens.length}). Tag at most ${MAX_TOKENS} per run.`);
      const evm = chain !== "solana";
      for (const t of tokens) {
        if (!(evm ? EVM : SOLANA).test(t.address)) throw new Error(`"${shown(t.address)}" is not a valid ${evm ? "EVM (0x...)" : "Solana"} token address.`);
      }
      return { chain, hours, tokens };
    }
    const out = { chain, hours, min_mcap: bucket(usd(raw.min_mcap, "Minimum market cap")), max_mcap: bucket(usd(raw.max_mcap, "Maximum market cap")), min_liquidity: bucket(usd(raw.min_liquidity, "Minimum liquidity")) };
    if (!(out.max_mcap > out.min_mcap)) throw new Error("The market-cap range is empty: the minimum must be below the maximum.");
    return out;
  }

  /** Query string for the API route of a view. */
  function apiQuery(view, i) {
    const q = new URLSearchParams({ chain: i.chain, hours: String(i.hours) });
    if (view === "tag") q.set("tokens", i.tokens.map((t) => t.address).join(","));
    else for (const k of FEED_KEYS) q.set(k, String(i[k]));
    return q.toString();
  }

  /** Page URL that reproduces a view's inputs (presets stay short). */
  function pageQuery(view, i, presetId) {
    if (presetId) return `?preset=${encodeURIComponent(presetId)}`;
    return `?view=${view}&${apiQuery(view, i)}`;
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const labels = new Map(presets.flatMap((p) => (p.inputs.tokens || []).map((t) => [t.address, t.label])));
    const wantPreset = params.get("preset");
    const hasTag = params.has("tokens");
    const hasFeed = FEED_KEYS.some((k) => params.has(k));
    let view = params.get("view");
    if (view && !["tag", "feed"].includes(view)) return { presets, labels, error: `Unknown view "${shown(view)}". Use tag or feed.`, view: "feed", inputs: DEFAULTS.feed };
    let preset = null;
    if (wantPreset) {
      preset = presets.find((p) => p.id === wantPreset);
      if (!preset) return { presets, labels, error: `Unknown preset "${shown(wantPreset)}". Presets: ${presets.map((p) => p.id).join(", ")}.`, view: "feed", inputs: DEFAULTS.feed };
    } else if (!hasTag && !hasFeed) {
      preset = presets.find((p) => p.view === view) || presets.find((p) => p.id === defaultId);
    }
    view = preset?.view || view || (hasTag ? "tag" : "feed");
    const raw = { ...DEFAULTS[view], ...(preset?.view === view ? preset.inputs : {}) };
    for (const k of ["chain", "hours", ...FEED_KEYS]) if (params.has(k)) raw[k] = params.get(k);
    if (hasTag) raw.tokens = splitTokens(params.get("tokens")).map((a) => ({ address: a, label: labels.get(a) ?? null }));
    const custom = hasTag || hasFeed || params.has("chain") || params.has("hours");
    try {
      return { presets, labels, view, presetId: custom ? null : preset?.id ?? null, inputs: validate(view, raw) };
    } catch (problem) {
      return { presets, labels, view, presetId: null, inputs: raw, error: problem.message };
    }
  }

  return { CHAINS, DEFAULTS, MAX_TOKENS, resolve, validate, splitTokens, apiQuery, pageQuery, loadPresets };
})();
