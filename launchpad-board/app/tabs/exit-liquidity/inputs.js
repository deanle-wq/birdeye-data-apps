"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?tokens=0xA,0xB&chain=base   up to 20 token addresses on one chain
//   &assets=ETH,USDC             optional: the pair assets that count as an exit (default per chain)
//   ?preset=b20                  one of presets/index.json
//   &embed=1                     cards only, for an iframe
// The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["base", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood", "solana"];
  const DEFAULT_CHAIN = "base";
  const MAX_TOKENS = 20;
  const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const ASSET_RX = /^[A-Za-z0-9.$_-]{1,16}$/;
  const splitList = (value) => String(value || "").split(/[\s,;]+/).map((v) => v.trim()).filter(Boolean);

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function validate(tokensValue, chainValue, assetsValue) {
    const chain = String(chainValue || DEFAULT_CHAIN).trim().toLowerCase();
    if (!CHAINS.includes(chain)) throw new Error(`"${chain.slice(0, 20)}" is not a supported chain.`);
    const tokens = [];
    const seen = new Set();
    for (const address of splitList(tokensValue)) {
      const ok = chain === "solana" ? SOLANA_RX.test(address) : EVM_RX.test(address);
      if (!ok) throw new Error(chain === "solana" ? `"${address.slice(0, 50)}" is not a Solana token address.` : `"${address.slice(0, 50)}" is not a ${chain} token address (0x followed by 40 hex characters).`);
      const key = chain === "solana" ? address : address.toLowerCase();
      if (!seen.has(key)) { seen.add(key); tokens.push(address); }
    }
    if (!tokens.length) throw new Error("Enter at least one token address.");
    if (tokens.length > MAX_TOKENS) throw new Error(`Up to ${MAX_TOKENS} tokens per card; you entered ${tokens.length}.`);
    const assets = splitList(assetsValue).map((a) => a.toUpperCase());
    const bad = assets.find((a) => !ASSET_RX.test(a));
    if (bad) throw new Error(`"${bad.slice(0, 20)}" is not a token symbol.`);
    return { tokens, chain, assets };
  }

  const fromPreset = (p) => ({ tokens: p.inputs.tokens, chain: p.inputs.chain, assets: p.inputs.assets || [], display: p.display || {}, presetId: p.id });
  const sameList = (a, b) => a.length === b.length && a.every((v, i) => v.toLowerCase() === String(b[i]).toLowerCase());

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const embed = params.get("embed") === "1";
    const { defaultId, presets } = await loadPresets();
    const raw = params.get("tokens") || params.get("token");
    if (raw) {
      try {
        const { tokens, chain, assets } = validate(raw, params.get("chain"), params.get("assets"));
        const preset = presets.find((p) => p.inputs.chain === chain && sameList(p.inputs.tokens, tokens) && !assets.length);
        return { config: preset ? fromPreset(preset) : { tokens, chain, assets, display: {}, presetId: null }, presets, embed };
      } catch (problem) {
        return { config: null, presets, embed, error: problem.message, raw: { tokens: raw, chain: params.get("chain") || DEFAULT_CHAIN, assets: params.get("assets") || "" } };
      }
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { config: fromPreset(preset), presets, embed };
  }

  return { CHAINS, DEFAULT_CHAIN, resolve, validate };
})();
