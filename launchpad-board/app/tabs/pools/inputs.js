"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?token=0x…&chain=base   any token on a chain Birdeye lists pools for
//   ?preset=b20             one of presets/index.json
//   (nothing)               the default preset
// The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["base", "solana", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood"];
  const DEFAULT_CHAIN = "base";
  const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function validate(tokenValue, chainValue) {
    const chain = String(chainValue || DEFAULT_CHAIN).trim().toLowerCase();
    if (!CHAINS.includes(chain)) throw new Error(`"${chain.slice(0, 20)}" is not a supported chain.`);
    const token = String(tokenValue || "").trim();
    if (!token) throw new Error("Enter a token address.");
    const ok = chain === "solana" ? SOLANA_RX.test(token) : EVM_RX.test(token);
    if (!ok) throw new Error(chain === "solana" ? `"${token.slice(0, 50)}" is not a Solana token address.` : `"${token.slice(0, 50)}" is not a ${chain} token address (0x followed by 40 hex characters).`);
    return { token, chain };
  }

  const fromPreset = (p) => ({ ...p.inputs, display: p.display || {}, presetId: p.id });

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    if (params.get("token")) {
      try {
        const { token, chain } = validate(params.get("token"), params.get("chain"));
        const preset = presets.find((p) => p.inputs.chain === chain && p.inputs.token.toLowerCase() === token.toLowerCase());
        return { config: preset ? fromPreset(preset) : { token, chain, display: {}, presetId: null }, presets };
      } catch (problem) {
        return { config: null, presets, error: problem.message, raw: { token: params.get("token"), chain: params.get("chain") || DEFAULT_CHAIN } };
      }
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { config: fromPreset(preset), presets };
  }

  return { CHAINS, DEFAULT_CHAIN, resolve, validate };
})();
