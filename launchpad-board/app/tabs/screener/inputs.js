"use strict";
// Reads the screener inputs from the URL or a preset, checks them and applies defaults.
//   ?preset=otc                                   the OTC launchpad (presets/index.json)
//   ?universe=birdeye&chain=base&min_holders=100  any chain on Birdeye's token list, with your gates: shown if
//                                                 the server has it cached; the Screen button runs it (POST)
//   (nothing)                                     the default preset
// URL values override the preset's. The server repeats the checks in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["solana", "base", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad"];
  const UNIVERSES = { birdeye: "Birdeye token list", otc: "OTC coin list (Solana)" };
  const SORTS = { volume_24h_usd: "24h volume", market_cap: "market cap", recent_listing_time: "newest listing" };
  const NUMBERS = {
    pages: [1, 5, 3], floor: [0, 1e12, 5000], mid: [1, 1e12, 100000], large: [1, 1e12, 1000000],
    min_holders: [0, 1e7, 50], min_traders: [0, 1e7, 25], trade_hours: [1, 720, 24], max_holders: [1, 1e9, 100000],
    fresh_hours: [0, 720, 24], fresh_min_holders: [0, 1e7, 25], fresh_min_traders: [0, 1e7, 15], fresh_trade_hours: [1, 720, 1],
    top: [1, 50, 12],
  };
  const FIELDS = ["universe", "chain", "sort", ...Object.keys(NUMBERS)];

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function validate(raw) {
    const chain = String(raw.chain || "solana").trim().toLowerCase();
    if (!CHAINS.includes(chain)) throw new Error(`"${chain.slice(0, 20)}" is not a supported chain.`);
    const universe = String(raw.universe || "birdeye").trim().toLowerCase();
    if (!UNIVERSES[universe]) throw new Error(`"${universe.slice(0, 20)}" is not a universe (birdeye or otc).`);
    if (universe === "otc" && chain !== "solana") throw new Error("The OTC coin list is on Solana: choose chain Solana.");
    const out = { universe, chain };
    if (raw.sort) {
      if (!SORTS[raw.sort]) throw new Error(`"${String(raw.sort).slice(0, 30)}" is not a sort.`);
      out.sort = raw.sort;
    }
    for (const [name, [min, max]] of Object.entries(NUMBERS)) {
      const v = raw[name];
      if (v === undefined || v === null || String(v).trim() === "") continue;
      const n = Number(v);
      if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be a number from ${min} to ${max}.`);
      out[name] = String(n);
    }
    const t = (k) => Number(out[k] ?? NUMBERS[k][2]);
    if (!(t("floor") < t("mid") && t("mid") < t("large"))) throw new Error("Tier bounds must rise: floor < mid < large.");
    return out;
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const asked = params.get("preset");
    const overrides = Object.fromEntries(FIELDS.filter((k) => params.has(k)).map((k) => [k, params.get(k)]));
    const custom = !asked && Object.keys(overrides).length > 0;
    const preset = custom ? null : presets.find((p) => p.id === asked) || presets.find((p) => p.id === defaultId) || presets[0];
    const raw = { ...(preset?.inputs || {}), ...overrides };
    try {
      return { config: { inputs: validate(raw), display: preset?.display || {}, presetId: preset && !Object.keys(overrides).length ? preset.id : null }, presets };
    } catch (problem) {
      return { config: null, presets, error: problem.message, raw };
    }
  }

  return { CHAINS, UNIVERSES, SORTS, NUMBERS, resolve, validate };
})();
