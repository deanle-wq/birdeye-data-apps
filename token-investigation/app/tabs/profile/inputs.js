"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?address=<token>   any token Birdeye knows (Solana by default)
//   &chain=bsc         solana (default), ethereum, base, bsc, arbitrum, optimism, polygon, avalanche, robinhood
//   &range=30D         price chart range: 1D, 7D (default), 30D, 1Y
//   &split=5           divide price by this (one token = 1/split share); default 1
//   &shares=13.1e9     optional: shows implied value = price x shares
//   &mark=157.86       optional: a reference price; shows the premium to it
//   ?preset=spacex     one of presets/index.json
//   (nothing)          the default preset
// The server repeats the address, chain and range checks in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["solana", "ethereum", "base", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "robinhood"];
  const RANGES = ["1D", "7D", "30D", "1Y"];
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const EVM_RX = /^0x[a-fA-F0-9]{40}$/;

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function chain(value) {
    const text = String(value ?? "").trim().toLowerCase();
    if (!text) return "solana";
    if (!CHAINS.includes(text)) throw new Error(`"${text.slice(0, 20)}" is not a supported chain. Use one of: ${CHAINS.join(", ")}.`);
    return text;
  }

  function address(value, chainId) {
    const text = String(value ?? "").trim();
    if (!text) throw new Error("Enter a token address.");
    const ok = chainId === "solana" ? SOLANA_RX.test(text) : EVM_RX.test(text);
    if (!ok) {
      const hint = chainId === "solana" ? "base58, 32 to 44 characters" : "0x and 40 hex characters";
      const extra = chainId === "solana" && EVM_RX.test(text) ? " This is an EVM token: pick its chain in the Chain menu." : "";
      throw new Error(`"${text.slice(0, 50)}" is not a ${chainId} token address (${hint}).${extra}`);
    }
    return text;
  }

  function range(value, fallback = "7D") {
    const text = String(value ?? "").trim().toUpperCase();
    if (!text) return fallback;
    if (!RANGES.includes(text)) throw new Error(`Range must be one of ${RANGES.join(", ")}.`);
    return text;
  }

  // Positive number, or null when empty. `name` is used in the message.
  function positive(value, name, { max = 1e15 } = {}) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || n > max) throw new Error(`${name} must be a number above 0${max < 1e15 ? ` and at most ${max}` : ""}.`);
    return n;
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const base = { presets };
    try {
      const rawAddress = params.get("address");
      let config;
      let warning = null;
      if (rawAddress !== null) {
        const chainId = chain(params.get("chain"));
        const addr = address(rawAddress, chainId);
        const preset = presets.find((p) => p.inputs.chain === chainId && p.inputs.address.toLowerCase() === addr.toLowerCase());
        config = { ...(preset?.inputs || {}), address: addr, chain: chainId, presetId: preset?.id || null };
      } else {
        const wanted = params.get("preset");
        const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
        if (wanted && preset.id !== wanted) warning = `No preset called "${wanted.slice(0, 40)}"; showing ${preset.label}.`;
        config = { ...preset.inputs, presetId: preset.id };
      }
      config.range = range(params.get("range"), config.range || "7D");
      config.split = positive(params.has("split") ? params.get("split") : config.split, "split", { max: 1e6 }) || 1;
      config.shares = positive(params.has("shares") ? params.get("shares") : config.shares, "shares");
      config.mark = positive(params.has("mark") ? params.get("mark") : config.mark, "mark");
      return { ...base, config, warning };
    } catch (problem) {
      return { ...base, config: null, error: problem.message };
    }
  }

  return { resolve, chain, address, range, positive, CHAINS, RANGES };
})();
