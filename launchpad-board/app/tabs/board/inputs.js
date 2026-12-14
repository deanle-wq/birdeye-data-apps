"use strict";
// Reads the launchpad config from the URL or a preset, checks it and applies defaults.
//   ?preset=b20                                      one of presets/index.json
//   ?list=meme_list&chain=solana&platform_ids=…      a config of your own (no preset): shown if the server has it
//                                                    cached; the Open button builds it (POST)
//   (nothing)                                        the default preset
// The server repeats the full validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["base", "solana", "ethereum", "bsc", "arbitrum", "optimism", "polygon", "avalanche", "zksync", "monad", "robinhood"];
  const LISTS = {
    token_list: { label: "Birdeye token list + address prefix", field: "prefixes", hint: "Address prefixes, comma-separated (0xb200000000000000,…). Empty keeps every token." },
    meme_list: { label: "Birdeye meme list + platform id", field: "platform_ids", hint: "Launchpad platform account(s), comma-separated (Birdeye meme_info.platform_id)." },
    public_list: { label: "Public coin list", field: "provider", hint: "Public list id: otc" },
    addresses: { label: "Fixed addresses", field: "addresses", hint: "Token addresses, comma-separated (up to 100)." },
  };
  const FIELDS = ["list", "chain", "prefixes", "pages", "vol_floor", "platform_ids", "provider", "addresses", "max_tokens", "type_rules", "default_type"];

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  /** Light check for fast feedback; returns the config with only the fields that apply. */
  function validate(raw) {
    const list = String(raw.list || "").trim();
    if (!LISTS[list]) throw new Error(`"${list.slice(0, 20)}" is not a list kind. Use one of: ${Object.keys(LISTS).join(", ")}.`);
    const chain = String(raw.chain || "solana").trim().toLowerCase();
    if (!CHAINS.includes(chain)) throw new Error(`"${chain.slice(0, 20)}" is not a supported chain.`);
    const field = LISTS[list].field;
    const value = String(raw[field] ?? "").trim();
    if (!value && list !== "token_list") throw new Error(`${list} needs ${field}.`);
    const out = { list, chain, [field]: value };
    for (const k of ["pages", "vol_floor", "max_tokens", "type_rules", "default_type"]) {
      if (raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== "") out[k] = String(raw[k]).trim();
    }
    if (list !== "token_list") { delete out.pages; delete out.vol_floor; }
    return out;
  }

  const fromPreset = (p) => ({ inputs: Object.fromEntries(Object.entries(p.inputs).map(([k, v]) => [k, String(v)])), display: p.display || {}, presetId: p.id });

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    if (params.get("list")) {
      const raw = Object.fromEntries(FIELDS.filter((k) => params.has(k)).map((k) => [k, params.get(k)]));
      try {
        return { config: { inputs: validate(raw), display: {}, presetId: null }, presets };
      } catch (problem) {
        return { config: null, presets, error: problem.message, raw };
      }
    }
    const asked = params.get("preset");
    const preset = presets.find((p) => p.id === asked) || presets.find((p) => p.id === defaultId) || presets[0];
    const note = asked && preset.id !== asked ? `No preset "${asked.slice(0, 30)}"; showing ${preset.id}.` : null;
    return { config: fromPreset(preset), presets, note };
  }

  return { CHAINS, LISTS, FIELDS, resolve, validate };
})();
