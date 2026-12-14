"use strict";
// Reads the inputs from the URL, the form or a preset, and validates them.
//   ?preset=<id>                one of presets/index.json
//   ?wallet=<address>           a Solana dev (creator) wallet (one: of a pasted list, the first is read and the page says so)
//   &check=40                   how many listed tokens (largest pump.fun market cap first) get a live Birdeye check, 0 to 250
//   &min_liquidity=1000         USD liquidity at or above which a checked token counts as still trading
//   &title=My%20dev             page title (optional)
// The server twin is api/_lib/inputs.mjs.
const Inputs = (() => {
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const EVM_RX = /^0x[0-9a-fA-F]{40}$/;
  const MAX_CHECK = 250;
  const MAX_MIN_LIQUIDITY = 10_000_000;

  function shortAddress(address) {
    const text = String(address || "");
    return text.length > 14 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
  }
  const blank = (v) => v === undefined || v === null || String(v).trim() === "";

  // This tab reads one wallet. A pasted list ("Label:<address>, Label <address>, <address>") gives its first Solana address and a note.
  const FIND_RX = /(?<![0-9A-Za-z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9A-Za-z])/;
  function firstWallet(value) {
    const text = String(value || "").trim();
    const found = [...new Set(text.match(new RegExp(FIND_RX.source, "g")) || [])];
    if (!found.length) return { address: text.replace(/[\s,;]+$/, ""), note: "" };
    const pick = found.find((a) => SOLANA_RX.test(a)) || found[0];
    return { address: pick, note: found.length > 1 ? `This tab reads one Solana wallet at a time: it shows the first of the ${found.length} entered (${shortAddress(pick)}).` : "" };
  }

  const defaultTitle = (address) => `Dev wallet · ${shortAddress(address)}`;

  /** Validate raw values; returns { config } or { error }. */
  function build({ wallet, check, min_liquidity, title }) {
    const { address, note } = firstWallet(wallet);
    if (!address) return { error: "Enter a Solana dev wallet address." };
    if (EVM_RX.test(address)) return { error: "This tab covers Solana pump.fun creators: enter a Solana address." };
    if (!SOLANA_RX.test(address)) return { error: `"${address.slice(0, 48)}" is not a Solana wallet address.` };
    const n = blank(check) ? 40 : Number(check);
    if (!Number.isInteger(n) || n < 0 || n > MAX_CHECK) return { error: `Live check must be a whole number of tokens from 0 to ${MAX_CHECK}.` };
    const liq = blank(min_liquidity) ? 1000 : Number(min_liquidity);
    if (!Number.isFinite(liq) || liq < 0 || liq > MAX_MIN_LIQUIDITY) return { error: `Minimum liquidity must be from 0 to ${MAX_MIN_LIQUIDITY} USD.` };
    const cleanTitle = String(title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    return { config: { wallet: address, check: n, min_liquidity: liq, title: cleanTitle || defaultTitle(address), customTitle: Boolean(cleanTitle), note } };
  }

  function apiQuery(config) {
    return new URLSearchParams({ wallet: config.wallet, check: String(config.check), min_liquidity: String(config.min_liquidity) });
  }

  function toSearch(config) {
    const params = apiQuery(config);
    if (config.check === 40) params.delete("check");
    if (config.min_liquidity === 1000) params.delete("min_liquidity");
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
      const raw = Object.fromEntries(["wallet", "check", "min_liquidity", "title"].map((k) => [k, params.get(k) || ""]));
      const { config, error } = build(raw);
      return { config: config ? { ...ownTitle(config, presets), presetId: null, eyebrow: "", lede: "" } : null, error, raw, presets };
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { ...fromPreset(preset), presets };
  }

  return { resolve, build, ownTitle, apiQuery, toSearch, fromPreset, shortAddress, firstWallet };
})();

if (typeof module !== "undefined") module.exports = Inputs;
