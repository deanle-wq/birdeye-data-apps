"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?address=<token>    any token (Solana by default)
//   &chain=base         solana (default), ethereum, base, bsc, arbitrum, optimism, polygon, avalanche, robinhood
//   &time_frame=24h     window Birdeye ranks traders over: 30m, 1h, 4h, 12h, 24h (default), 3d, 7d, 90d
//   &sort_by=volume     volume (default), trade, total_pnl, realized_pnl, unrealized_pnl
//   &sort_type=desc     desc = top (default), asc = bottom (for PnL: biggest losers)
//   &limit=50           traders to load, 10 to 100 in steps of 10
//   &wallet=<wallet>    optional: also look up this wallet's PnL on the token
//   ?preset=laptop      one of presets/index.json
//   (nothing)           the default preset
// The server repeats every check in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["solana", "ethereum", "base", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "robinhood"];
  const TIME_FRAMES = ["30m", "1h", "4h", "12h", "24h", "3d", "7d", "90d"];
  const SORT_BY = ["volume", "trade", "total_pnl", "realized_pnl", "unrealized_pnl"];
  const SORT_TYPES = ["desc", "asc"];
  const DEFAULTS = { time_frame: "24h", sort_by: "volume", sort_type: "desc", limit: 50 };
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

  function address(value, chainId, kind = "token") {
    const text = String(value ?? "").trim();
    if (!text) throw new Error(`Enter a ${kind} address.`);
    const ok = chainId === "solana" ? SOLANA_RX.test(text) : EVM_RX.test(text);
    if (!ok) {
      const hint = chainId === "solana" ? "base58, 32 to 44 characters" : "0x and 40 hex characters";
      const extra = kind === "token" && chainId === "solana" && EVM_RX.test(text) ? " This is an EVM token: pick its chain in the Chain menu." : "";
      throw new Error(`"${text.slice(0, 50)}" is not a ${chainId} ${kind} address (${hint}).${extra}`);
    }
    return text;
  }

  function oneOf(value, list, name, fallback) {
    const text = String(value ?? "").trim().toLowerCase();
    if (!text) return fallback;
    if (!list.includes(text)) throw new Error(`${name} must be one of ${list.join(", ")}.`);
    return text;
  }

  function limit(value, fallback = DEFAULTS.limit) {
    if (value === null || value === undefined || value === "") return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 10 || n > 100 || n % 10) throw new Error("limit must be 10 to 100 in steps of 10.");
    return n;
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    try {
      let config;
      let warning = null;
      if (params.get("address") !== null) {
        const chainId = chain(params.get("chain"));
        const addr = address(params.get("address"), chainId);
        const preset = presets.find((p) => p.inputs.chain === chainId && p.inputs.address.toLowerCase() === addr.toLowerCase());
        config = { ...DEFAULTS, ...(preset?.inputs || {}), address: addr, chain: chainId, presetId: preset?.id || null };
      } else {
        const wanted = params.get("preset");
        const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
        if (wanted && preset.id !== wanted) warning = `No preset called "${wanted.slice(0, 40)}"; showing ${preset.label}.`;
        config = { ...DEFAULTS, ...preset.inputs, presetId: preset.id };
      }
      config.time_frame = oneOf(params.get("time_frame"), TIME_FRAMES, "time_frame", config.time_frame);
      config.sort_by = oneOf(params.get("sort_by"), SORT_BY, "sort_by", config.sort_by);
      config.sort_type = oneOf(params.get("sort_type"), SORT_TYPES, "sort_type", config.sort_type);
      config.limit = limit(params.get("limit"), config.limit);
      config.wallet = params.get("wallet") ? address(params.get("wallet"), config.chain, "wallet") : null;
      return { presets, config, warning };
    } catch (problem) {
      return { presets, config: null, error: problem.message };
    }
  }

  return { resolve, chain, address, limit, CHAINS, TIME_FRAMES, SORT_BY, SORT_TYPES, DEFAULTS };
})();
