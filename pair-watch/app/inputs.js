"use strict";
// Reads the input from the URL or a preset, validates it and builds the API query.
//   ?preset=ttwo-gta6                                  one of presets/index.json
//   ?quote=<Solana token address>                      any quote token: every coin paired against it
//     &themes=Frogs=pepe|frog;Dogs=dog|inu             optional name rules, one theme per ";"
//     &search=pepe,frog                                optional: coins named after a theme that trade elsewhere
//     &since=2026-11-01                                optional: start of the daily launch chart
//     &milestone=2026-11-18T11:00:00Z|the unlock       optional: "N since …" count and a chart marker
//     &baselines=2026-11-19T14:30:00Z|Since the open   optional: moves since a moment, split by base asset
//     &sides=quote                                     optional: only pools priced in the token (default both sides)
//     &title=My Pair Watch                             optional page title
//   (nothing)                                          the default preset
// The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const ADDRESS_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const PARAMS = ["quote", "chain", "themes", "search", "since", "milestone", "baselines", "sides", "title"];

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(
      index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())),
    );
    return { defaultId: index.default, presets };
  }

  /** Checks the form values; returns URL parameters for a custom input. */
  function validateCustom(values) {
    const quote = String(values.quote || "").trim();
    if (!quote) throw new Error("Paste a quote token address.");
    if (!ADDRESS_RX.test(quote)) throw new Error("That is not a Solana token address (32 to 44 base58 characters).");
    const params = new URLSearchParams({ quote });
    const themes = String(values.themes || "").split(";").map((t) => t.trim()).filter(Boolean);
    if (themes.length > 8) throw new Error("Use at most 8 themes.");
    for (const t of themes) {
      const [label, words = label] = t.includes("=") ? t.split("=") : [t, t];
      if (!label.trim() || label.trim().length > 40) throw new Error(`Theme "${t.slice(0, 40)}" needs a name of 1 to 40 characters.`);
      if (words.split("|").some((w) => w.trim().length < 2)) throw new Error(`Theme "${label.trim()}": each word needs at least 2 characters (Frogs=pepe|frog).`);
    }
    if (themes.length) params.set("themes", themes.join(";"));
    const search = String(values.search || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (search.length && !themes.length) throw new Error("Search words need at least one theme.");
    if (search.length) params.set("search", search.join(","));
    if (values.movesFrom) {
      const at = Date.parse(`${values.movesFrom}:00Z`);
      if (!Number.isFinite(at)) throw new Error("Pick a valid date and time for the moves baseline (UTC).");
      params.set("baselines", `${new Date(at).toISOString().replace(".000", "")}|Since ${values.movesFrom.replace("T", " ")} UTC`);
    }
    return params;
  }

  /** { query: URLSearchParams for /api/*, presetId, preset, presets, error } */
  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    if (params.has("quote")) {
      const quote = String(params.get("quote") || "").trim();
      if (!ADDRESS_RX.test(quote)) {
        return { query: null, presetId: null, preset: null, presets, error: quote ? `"${quote.slice(0, 60)}" is not a Solana token address (32 to 44 base58 characters).` : "Paste a quote token address." };
      }
      const query = new URLSearchParams();
      PARAMS.forEach((name) => params.get(name) && query.set(name, params.get(name)));
      return { query, presetId: null, preset: null, presets };
    }
    const wanted = params.get("preset");
    const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
    const error = wanted && preset.id !== wanted ? `Unknown preset "${wanted.slice(0, 40)}"; showing ${preset.label}.` : null;
    return { query: new URLSearchParams({ preset: preset.id }), presetId: preset.id, preset, presets, error };
  }

  return { resolve, validateCustom };
})();
