"use strict";
// Reads the inputs from the URL, the form or a preset, and validates them.
//   ?preset=<id>                        one of presets/index.json
//   ?wallets=Alice:<address>,<address>  up to 20 wallets; a label before ":" is optional (same format as the Portfolio tab)
//   &hours=48                           window, 1-168 hours
//   &min_usd=50                         smallest trade counted, USD
//   &min_wallets=2                      a token needs this many distinct buyers, 2-20
//   &evm_chain=bsc                      chain for 0x wallets: bsc, base or ethereum
//   &title=My%20wallets                 page title (optional)
// The server twin (same ?wallets= format) is api/_lib/inputs.mjs.
const Inputs = (() => {
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const EVM_RX = /^0x[0-9a-fA-F]{40}$/;
  const FIND_RX = /(?<![0-9A-Za-z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9A-Za-z])/;
  const MAX_WALLETS = 20;
  const DEFAULT_TITLE = "Bought together";
  const EVM_CHAINS = ["bsc", "base", "ethereum"];
  const LIMITS = {
    hours: { min: 1, max: 168, fallback: 48, integer: true, label: "Window (hours)" },
    min_usd: { min: 0, max: 1_000_000, fallback: 50, integer: false, label: "Minimum trade (USD)" },
    min_wallets: { min: 2, max: 20, fallback: 2, integer: true, label: "Minimum wallets" },
  };

  function kindOf(address) {
    if (SOLANA_RX.test(address)) return "solana";
    if (EVM_RX.test(address)) return "evm";
    return null;
  }

  function cleanLabel(text) {
    return String(text || "").replace(/^[\s:=,|\-–]+|[\s:=,|\-–]+$/g, "").replace(/\s+/g, " ").slice(0, 40);
  }

  /** Parse a wallet list: entries split by new lines or commas; each holds one address and an optional label. */
  function parseWallets(text) {
    const wallets = [];
    const problems = [];
    const seen = new Set();
    const entries = String(text || "").split(/[\n,;]+/).map((entry) => entry.trim()).filter(Boolean);
    for (const entry of entries) {
      const match = entry.match(FIND_RX);
      if (!match) {
        problems.push(`"${entry.slice(0, 40)}" has no Solana or 0x wallet address.`);
        continue;
      }
      const address = match[0];
      const key = address.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      wallets.push({ label: cleanLabel(entry.replace(address, " ")), address, kind: kindOf(address) });
    }
    if (wallets.length > MAX_WALLETS) {
      problems.push(`Up to ${MAX_WALLETS} wallets per view; the first ${MAX_WALLETS} are used.`);
      wallets.length = MAX_WALLETS;
    }
    return { wallets, problems };
  }

  function toText(wallets) {
    return wallets.map((w) => (w.label ? `${w.label} ${w.address}` : w.address)).join("\n");
  }

  function toParam(wallets) {
    return wallets.map((w) => (w.label ? `${w.label.replace(/[,:]/g, " ")}:${w.address}` : w.address)).join(",");
  }

  /** Validate the numeric settings and the EVM chain; a bad value is reported and replaced by its default. */
  function settings(raw = {}) {
    const values = {};
    const problems = [];
    for (const [name, rule] of Object.entries(LIMITS)) {
      const value = raw[name];
      if (value === undefined || value === null || value === "") { values[name] = rule.fallback; continue; }
      const n = Number(value);
      if (!Number.isFinite(n) || n < rule.min || n > rule.max || (rule.integer && !Number.isInteger(n))) {
        problems.push(`${rule.label} must be ${rule.integer ? "a whole number" : "a number"} from ${rule.min} to ${rule.max}; using ${rule.fallback}.`);
        values[name] = rule.fallback;
      } else {
        values[name] = n;
      }
    }
    const chain = String(raw.evm_chain || "bsc").trim().toLowerCase();
    if (EVM_CHAINS.includes(chain)) values.evm_chain = chain;
    else { problems.push(`EVM chain must be one of: ${EVM_CHAINS.join(", ")}; using bsc.`); values.evm_chain = "bsc"; }
    return { values, problems };
  }

  function toSearch(config) {
    const params = new URLSearchParams({ wallets: toParam(config.wallets) });
    for (const [name, rule] of Object.entries(LIMITS)) if (config.settings[name] !== rule.fallback) params.set(name, String(config.settings[name]));
    if (config.settings.evm_chain !== "bsc") params.set("evm_chain", config.settings.evm_chain);
    if (config.title !== DEFAULT_TITLE) params.set("title", config.title);
    return `?${params}`;
  }

  // A preset's title names its own wallets. Left in the form, or carried in a link, with other wallets it is dropped.
  const idsOf = (wallets) => wallets.map((w) => (kindOf(w.address) === "evm" ? w.address.toLowerCase() : w.address)).sort().join(",");
  function ownTitle(title, wallets, presets) {
    const borrowed = presets?.some((p) => p.inputs.title === title && idsOf(p.inputs.wallets) !== idsOf(wallets));
    return borrowed ? DEFAULT_TITLE : title;
  }

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function fromPreset(preset) {
    const { wallets } = parseWallets(toText(preset.inputs.wallets));
    return {
      presetId: preset.id,
      title: preset.inputs.title || DEFAULT_TITLE,
      eyebrow: preset.display?.eyebrow || "",
      lede: preset.display?.lede || "",
      wallets,
      settings: settings(preset.inputs).values,
      problems: [],
    };
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const raw = params.get("wallets");
    if (raw !== null) {
      const { wallets, problems } = parseWallets(raw);
      const checked = settings(Object.fromEntries(params));
      const title = ownTitle(String(params.get("title") || "").replace(/\s+/g, " ").trim().slice(0, 80) || DEFAULT_TITLE, wallets, presets);
      return { config: { presetId: null, title, eyebrow: "", lede: "", wallets, settings: checked.values, problems: [...problems, ...checked.problems], raw }, presets };
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { config: fromPreset(preset), presets };
  }

  return { resolve, parseWallets, ownTitle, toText, toParam, settings, toSearch, fromPreset, kindOf, MAX_WALLETS, DEFAULT_TITLE, EVM_CHAINS, LIMITS };
})();

if (typeof module !== "undefined") module.exports = Inputs;
