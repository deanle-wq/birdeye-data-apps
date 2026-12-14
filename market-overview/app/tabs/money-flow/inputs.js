"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?address=<mint>           token for cards 1-3, 5 and the rank in card 6 (?token= also works)
//   ?tokens=<mint>,<mint>     card 4 batch (up to 20)
//   ?cards=flow,tags          show only some cards
//   ?frames= ?overview_frames= ?window= ?tags= ?hours= ?interval= ?sort= ?style=   card knobs
//   ?preset=ansem             one of presets/index.json; (nothing) = the default preset
// The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["solana"];
  const CARDS = ["flow", "overview", "trade", "batch", "tags", "smart-list"];
  const FRAME_VALUES = ["30m", "1h", "2h", "4h", "8h", "24h"];
  const WINDOW_VALUES = ["1m", "5m", "30m", "1h", "2h", "4h", "8h", "24h"];
  const TRACKER_TAGS = ["smart_trader", "kol", "sniper", "dev"];
  const INTERVALS = ["1d", "7d", "30d"];
  const SORTS = ["smart_traders_no", "net_flow", "market_cap"];
  const STYLES = ["all", "risk_averse", "risk_balancers", "trenchers"];
  const MAX_BATCH = 20;
  const MAX_HOURS = 48;
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

  const list = (v) => (Array.isArray(v) ? v : String(v || "").split(/[\s,;]+/)).map((x) => String(x).trim()).filter(Boolean);

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function address(value) {
    const a = String(value || "").trim();
    if (!a) throw new Error("Enter a Solana token address.");
    if (!SOLANA_RX.test(a)) throw new Error(`"${a.slice(0, 50)}" is not a Solana token address.`);
    return a;
  }

  function tokens(value) {
    const out = [];
    for (const a of list(value)) {
      if (!SOLANA_RX.test(a)) throw new Error(`Batch: "${a.slice(0, 50)}" is not a Solana token address.`);
      if (!out.includes(a)) out.push(a);
    }
    if (!out.length) throw new Error("Enter at least one Solana token address for the batch card.");
    if (out.length > MAX_BATCH) throw new Error(`Up to ${MAX_BATCH} tokens per batch call; you entered ${out.length}.`);
    return out;
  }

  function subset(value, allowed, label) {
    const items = list(value).map((x) => x.toLowerCase());
    const bad = items.find((x) => !allowed.includes(x));
    if (bad) throw new Error(`"${bad.slice(0, 20)}" is not a valid ${label}. Use: ${allowed.join(", ")}.`);
    return allowed.filter((x) => items.includes(x));
  }

  function one(value, allowed, label) {
    const id = String(value).trim().toLowerCase();
    if (!allowed.includes(id)) throw new Error(`"${id.slice(0, 20)}" is not a valid ${label}. Use: ${allowed.join(", ")}.`);
    return id;
  }

  /** Preset inputs overridden by whatever the URL sets. Throws on the first bad value. */
  function merge(base, params) {
    const c = { ...base };
    const get = (k) => params.get(k);
    if (get("chain")) {
      const chain = get("chain").trim().toLowerCase();
      if (!CHAINS.includes(chain)) throw new Error(`Birdeye returns money flow on Solana only; "${chain.slice(0, 20)}" is not supported.`);
      c.chain = chain;
    }
    const addr = get("address") ?? get("token");
    if (addr !== null) c.address = address(addr);
    if (get("tokens")) c.tokens = tokens(get("tokens"));
    if (get("cards")) c.cards = subset(get("cards"), CARDS, "card");
    if (get("frames")) c.frames = subset(get("frames"), FRAME_VALUES, "money flow frame");
    if (get("overview_frames")) c.overview_frames = subset(get("overview_frames"), FRAME_VALUES, "overview frame");
    if (get("window")) c.window = one(get("window"), WINDOW_VALUES, "Trade Data window");
    if (get("tags")) {
      if (list(get("tags")).includes("smart_money")) throw new Error('The Wallet Tags Tracker calls this cohort "smart_trader"; use smart_trader.');
      c.tags = subset(get("tags"), TRACKER_TAGS, "Wallet Tags Tracker tag");
    }
    if (get("hours")) {
      const n = Number(get("hours"));
      if (!Number.isInteger(n) || n < 1 || n > MAX_HOURS) throw new Error(`Hours must be a whole number from 1 to ${MAX_HOURS}.`);
      c.hours = n;
    }
    if (get("interval")) c.interval = one(get("interval"), INTERVALS, "Smart Money list interval");
    if (get("sort")) c.sort = one(get("sort"), SORTS, "Smart Money list sort");
    if (get("style")) c.style = one(get("style"), STYLES, "trader style");
    if (!c.cards || !c.cards.length) c.cards = [...CARDS];
    return c;
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    try {
      const config = merge(preset.inputs, params);
      const custom = config.address !== preset.inputs.address;
      return { config: { ...config, display: custom ? {} : preset.display || {}, presetId: custom ? null : preset.id }, presets };
    } catch (problem) {
      return { config: null, presets, error: problem.message, raw: { address: params.get("address") ?? params.get("token") ?? "" } };
    }
  }

  return { CHAINS, CARDS, resolve, address, tokens };
})();
