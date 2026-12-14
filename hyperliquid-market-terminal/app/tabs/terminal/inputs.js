"use strict";
// Reads the market input from the URL or a preset, validates it and applies defaults.
//   ?market=xyz:TSLA   any Hyperliquid perps market Birdeye lists
//   ?preset=zec        one of presets/index.json
//   (nothing)          the default preset
// The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const MARKET_RX = /^(?:[a-z]{1,8}:)?[A-Za-z0-9]{1,20}$/;

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(
      index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())),
    );
    return { defaultId: index.default, presets };
  }

  // Display values for a market that has no preset: built from the symbol alone.
  function fromSymbol(symbol) {
    const [dex, base] = symbol.includes(":") ? symbol.split(":") : [null, symbol];
    return {
      symbol,
      name: base,
      market: `${base} perp`,
      description: `${symbol} perpetual futures liquidation intelligence on Hyperliquid${dex ? ` (${dex} market)` : ""}`,
      mark: base.replace(/^k(?=[A-Z])/, "").charAt(0) || "?",
      logo: "",
      presetId: null,
    };
  }

  function fromPreset(preset) {
    return { symbol: preset.inputs.market, ...preset.display, presetId: preset.id };
  }

  function validate(symbol) {
    const value = String(symbol || "").trim();
    if (!MARKET_RX.test(value)) throw new Error(`"${value.slice(0, 40)}" is not a Hyperliquid market symbol. Try BTC, kPEPE or xyz:TSLA.`);
    return value;
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const market = params.get("market");
    if (market) {
      let symbol;
      try {
        symbol = validate(market);
      } catch (problem) {
        return { config: null, presets, error: problem.message, raw: market };
      }
      const preset = presets.find((p) => p.inputs.market.toLowerCase() === symbol.toLowerCase());
      return { config: preset ? fromPreset(preset) : fromSymbol(symbol), presets };
    }
    const wanted = params.get("preset");
    const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
    return { config: fromPreset(preset), presets };
  }

  return { resolve, validate };
})();
