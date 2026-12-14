"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?tokens=<a>,<b>&chain=solana     any list of tokens on one chain (up to 50)
//   ?top=10&chain=robinhood          the chain's top N by 24h volume (used when no tokens are given)
//   ?protocols=<slug>,<slug>         DefiLlama protocol slugs for the revenue column (optional)
//   ?preset=solana-privacy           one of presets/index.json; (nothing) = the default preset
// The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["solana", "ethereum", "bsc", "base", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood"];
  const DEFAULT_CHAIN = "solana";
  const MAX_TOKENS = 50, MAX_TOP = 50, MAX_PROTOCOLS = 10;
  const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const SLUG_RX = /^[a-z0-9][a-z0-9.-]{0,63}$/;
  const list = (v) => (Array.isArray(v) ? v : String(v || "").split(/[\s,;]+/)).map((x) => String(x).trim()).filter(Boolean);

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function validate({ chain: chainValue, tokens: tokensValue, top: topValue, protocols: protocolsValue }) {
    const chain = String(chainValue || DEFAULT_CHAIN).trim().toLowerCase();
    if (!CHAINS.includes(chain)) throw new Error(`"${chain.slice(0, 20)}" is not a supported chain.`);
    const tokens = [];
    for (const a of list(tokensValue)) {
      const ok = chain === "solana" ? SOLANA_RX.test(a) : EVM_RX.test(a);
      if (!ok) throw new Error(chain === "solana" ? `"${a.slice(0, 50)}" is not a Solana token address.` : `"${a.slice(0, 50)}" is not a ${chain} token address (0x followed by 40 hex characters).`);
      if (!tokens.some((t) => t.toLowerCase() === a.toLowerCase())) tokens.push(a);
    }
    if (tokens.length > MAX_TOKENS) throw new Error(`Up to ${MAX_TOKENS} tokens per board; you entered ${tokens.length}.`);
    let top = null;
    if (topValue !== undefined && topValue !== null && String(topValue).trim() !== "") {
      top = Number(topValue);
      if (!Number.isInteger(top) || top < 1 || top > MAX_TOP) throw new Error(`Top must be a whole number from 1 to ${MAX_TOP}.`);
    }
    if (!tokens.length && !top) throw new Error("Enter token addresses, or a Top N to rank the chain's tokens by 24h volume.");
    const protocols = list(protocolsValue).map((s) => s.toLowerCase());
    const bad = protocols.find((s) => !SLUG_RX.test(s));
    if (bad) throw new Error(`"${bad.slice(0, 40)}" is not a DefiLlama protocol slug.`);
    if (protocols.length > MAX_PROTOCOLS) throw new Error(`Up to ${MAX_PROTOCOLS} revenue protocols.`);
    return { chain, tokens, top: tokens.length ? null : top, protocols: [...new Set(protocols)] };
  }

  const fromPreset = (p) => ({ ...validate(p.inputs), display: p.display || {}, presetId: p.id });
  const has = (params) => ["tokens", "top", "chain", "protocols"].some((k) => params.has(k));

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    if (!has(params)) return { config: fromPreset(preset), presets };
    const raw = {
      chain: params.get("chain") ?? preset.inputs.chain,
      tokens: params.get("tokens") ?? (params.has("top") ? "" : preset.inputs.tokens),
      top: params.get("top") ?? (params.has("tokens") ? null : preset.inputs.top),
      // a custom board (own tokens or a top N) does not inherit the preset's revenue slugs
      protocols: params.get("protocols") ?? (params.has("tokens") || params.has("top") ? "" : preset.inputs.protocols),
    };
    try {
      return { config: { ...validate(raw), display: {}, presetId: null }, presets };
    } catch (problem) {
      return { config: null, presets, error: problem.message, raw };
    }
  }

  return { CHAINS, DEFAULT_CHAIN, resolve, validate };
})();
