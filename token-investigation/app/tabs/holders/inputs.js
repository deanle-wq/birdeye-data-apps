"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?address=<mint>   any Solana token (the shell passes its token here)
//   &chain=solana     optional; the holder list covers Solana only
//   &top=100|500      bubbles drawn (the server always reads the top 500)
//   &trend=4D|30D|90D holders vs price window (default 30D)
//   ?preset=tjr       one of presets/index.json
//   (nothing)         the default preset
// The server repeats the address and chain checks in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["solana"];
  const DEFAULT_CHAIN = "solana";
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const VIEWS = [100, 500];
  const DEFAULT_VIEW = 500;
  const TRENDS = ["4D", "30D", "90D"];
  const DEFAULT_TREND = "30D";

  function validateChain(value) {
    const chain = String(value ?? "").trim().toLowerCase();
    if (!chain) return DEFAULT_CHAIN;
    if (!CHAINS.includes(chain)) throw new Error(`The holder map reads Solana tokens only; the chain chosen is ${chain.slice(0, 20)}. Pick solana in the chain menu, or open Profile, Early buyers or Top traders for this token.`);
    return chain;
  }

  function validateAddress(value) {
    const address = String(value ?? "").trim();
    if (!address) throw new Error("Enter a token address.");
    if (!SOLANA_RX.test(address)) throw new Error(`"${address.slice(0, 50)}" is not a solana token address (base58, 32 to 44 characters).`);
    return address;
  }

  function validateTop(value) {
    if (value === null || value === undefined || value === "") return DEFAULT_VIEW;
    const top = Number(value);
    if (!VIEWS.includes(top)) throw new Error(`Top must be one of ${VIEWS.join(", ")}.`);
    return top;
  }

  function validateTrend(value) {
    const trend = String(value ?? "").trim().toUpperCase();
    if (!trend) return DEFAULT_TREND;
    if (!TRENDS.includes(trend)) throw new Error(`The holders vs price window must be one of ${TRENDS.join(", ")}.`);
    return trend;
  }

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  // { config, presets, warning } or { error, raw, presets } for input that fails a check.
  async function resolve(search = window.location.search) {
    const params = new URLSearchParams(search);
    const { defaultId, presets } = await loadPresets();
    try {
      const top = params.has("top") ? validateTop(params.get("top")) : undefined;
      const trend = validateTrend(params.get("trend"));
      if (params.has("address")) {
        const chain = validateChain(params.get("chain"));
        const address = validateAddress(params.get("address"));
        const preset = presets.find((p) => p.inputs.address === address);
        return { presets, config: { address, chain, top: top ?? preset?.inputs.top ?? DEFAULT_VIEW, trend, presetId: preset?.id || null } };
      }
      const wanted = params.get("preset");
      const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
      const warning = wanted && preset.id !== wanted ? `No preset called "${wanted.slice(0, 40)}"; showing ${preset.label}.` : null;
      return { presets, warning, config: { address: preset.inputs.address, chain: preset.inputs.chain || DEFAULT_CHAIN, top: top ?? preset.inputs.top ?? DEFAULT_VIEW, trend, presetId: preset.id } };
    } catch (problem) {
      return { presets, error: problem.message, raw: params.get("address") || "" };
    }
  }

  return { resolve, validateChain, validateAddress, validateTop, validateTrend, CHAINS, VIEWS, DEFAULT_VIEW, TRENDS, DEFAULT_TREND };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Inputs;
