"use strict";
// Reads the inputs from the URL, the form or a preset, and validates them.
//   ?preset=<id>                           one of presets/index.json
//   ?wallet=<address>                      a Solana address, or an 0x address (one: of a pasted list, the first is read and the page says so)
//   &chains=bsc,base                       0x wallets only: any of bsc, base, ethereum, robinhood, monad (default: all five)
//   &duration=30d                          all (default), 90d, 30d, 7d, 24h
//   &title=My%20wallet                     page title (optional)
// The server twin is api/_lib/inputs.mjs.
const Inputs = (() => {
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const EVM_RX = /^0x[0-9a-fA-F]{40}$/;
  const EVM_CHAINS = ["bsc", "base", "ethereum", "robinhood", "monad"];
  const DURATIONS = ["all", "90d", "30d", "7d", "24h"];
  const CHAIN_NAMES = { solana: "Solana", bsc: "BNB Chain", base: "Base", ethereum: "Ethereum", robinhood: "Robinhood Chain", monad: "Monad" };
  const PERIOD_NAMES = { all: "All time", "90d": "Last 90 days", "30d": "Last 30 days", "7d": "Last 7 days", "24h": "Last 24 hours" };

  function kindOf(address) {
    if (SOLANA_RX.test(address)) return "solana";
    if (EVM_RX.test(address)) return "evm";
    return null;
  }

  function shortAddress(address) {
    const text = String(address || "");
    return text.length > 14 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
  }

  // This tab reads one wallet. A pasted list ("Label:<address>, Label <address>, <address>") gives its first address and a note.
  const FIND_RX = /(?<![0-9A-Za-z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9A-Za-z])/;
  function firstWallet(value) {
    const text = String(value || "").trim();
    const found = [...new Set(text.match(new RegExp(FIND_RX.source, "g")) || [])];
    if (!found.length) return { address: text.replace(/[\s,;]+$/, ""), note: "" };
    const pick = found[0];
    return { address: pick, note: found.length > 1 ? `This tab reads one wallet at a time: it shows the first of the ${found.length} entered (${shortAddress(pick)}).` : "" };
  }

  const defaultTitle = (address) => `Token PnL · ${shortAddress(address)}`;

  /** Validate raw values; returns { config } or { error }. */
  function build({ wallet, chains, duration, title }) {
    const { address, note } = firstWallet(wallet);
    if (!address) return { error: "Enter a wallet address: a Solana address, or an 0x address for EVM chains." };
    const kind = kindOf(address);
    if (!kind) return { error: `"${address.slice(0, 48)}" is not a Solana or 0x wallet address.` };
    let list;
    if (kind === "solana") {
      list = ["solana"];
    } else {
      const asked = (Array.isArray(chains) ? chains : String(chains || "").split(","))
        .map((c) => String(c).trim().toLowerCase()).filter(Boolean);
      const unknown = asked.filter((c) => !EVM_CHAINS.includes(c));
      if (unknown.length) return { error: `Unknown chain "${unknown[0].slice(0, 20)}". For an 0x wallet use: ${EVM_CHAINS.join(", ")}.` };
      list = asked.length ? EVM_CHAINS.filter((c) => asked.includes(c)) : [...EVM_CHAINS];
    }
    const period = String(duration || "all").trim().toLowerCase();
    if (!DURATIONS.includes(period)) return { error: `Period must be one of: ${DURATIONS.join(", ")}.` };
    const cleanTitle = String(title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    return {
      config: {
        wallet: address,
        kind,
        chains: list,
        duration: period,
        title: cleanTitle || defaultTitle(address),
        customTitle: Boolean(cleanTitle),
        note,
      },
    };
  }

  function toSearch(config) {
    const params = new URLSearchParams({ wallet: config.wallet });
    if (config.kind === "evm" && config.chains.length !== EVM_CHAINS.length) params.set("chains", config.chains.join(","));
    if (config.duration !== "all") params.set("duration", config.duration);
    if (config.customTitle) params.set("title", config.title);
    return `?${params}`;
  }

  // A preset's title names its own wallet. Left in the form, or carried in a link, with another wallet it is dropped.
  function ownTitle(config, presets) {
    if (!config?.customTitle || !presets?.some((p) => p.inputs.title === config.title && build(p.inputs).config?.wallet !== config.wallet)) return config;
    return { ...config, title: defaultTitle(config.wallet), customTitle: false };
  }

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function fromPreset(preset) {
    const { config, error } = build(preset.inputs);
    if (error) return { config: null, error: `Preset ${preset.id}: ${error}` };
    return { config: { ...config, presetId: preset.id, eyebrow: preset.display?.eyebrow || "", lede: preset.display?.lede || "" } };
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    if (params.has("wallet")) {
      const raw = {
        wallet: params.get("wallet"),
        chains: params.get("chains") || "",
        duration: params.get("duration") || "all",
        title: params.get("title") || "",
      };
      const { config, error } = build(raw);
      return { config: config ? { ...ownTitle(config, presets), presetId: null, eyebrow: "", lede: "" } : null, error, raw, presets };
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { ...fromPreset(preset), presets };
  }

  return { resolve, build, ownTitle, toSearch, fromPreset, kindOf, shortAddress, firstWallet, EVM_CHAINS, DURATIONS, CHAIN_NAMES, PERIOD_NAMES };
})();

if (typeof module !== "undefined") module.exports = Inputs;
