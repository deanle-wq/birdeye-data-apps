"use strict";
// Reads the market input from the URL or a preset and validates it.
//   ?market=xyz:TSLA   any Hyperliquid perps market Birdeye lists
//   ?preset=ant        one of presets/index.json
//   &embed=1           card only, for an iframe
const Inputs = (() => {
  const MARKET_RX = /^(?:[a-z]{1,8}:)?[A-Za-z0-9]{1,20}$/;

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function fromSymbol(symbol) {
    const base = symbol.includes(":") ? symbol.split(":")[1] : symbol;
    return { symbol, name: base, pair: `${base} perp`, mark: base.replace(/^k(?=[A-Z])/, "").charAt(0) || "?", note: "", presetId: null };
  }

  function validate(value) {
    const symbol = String(value || "").trim();
    if (!MARKET_RX.test(symbol)) throw new Error(`"${symbol.slice(0, 40)}" is not a Hyperliquid market symbol. Try BTC, kPEPE or xyz:TSLA.`);
    return symbol;
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const embed = params.get("embed") === "1";
    const { defaultId, presets } = await loadPresets();
    const market = params.get("market");
    if (market) {
      let symbol;
      try { symbol = validate(market); } catch (problem) { return { config: null, error: problem.message, raw: market, presets, embed }; }
      const preset = presets.find((p) => p.inputs.market.toLowerCase() === symbol.toLowerCase());
      return { config: preset ? { symbol: preset.inputs.market, ...preset.display, presetId: preset.id } : fromSymbol(symbol), presets, embed };
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { config: { symbol: preset.inputs.market, ...preset.display, presetId: preset.id }, presets, embed };
  }

  return { resolve, validate };
})();
