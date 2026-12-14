"use strict";
// Reads the narrative input from the URL, validates it and builds the API query.
//   ?preset=safu                                   one of presets/index.json
//   ?keywords=a,b&start=2026-12-01T23:00:00Z       any narrative from the last 7 days
//     &baseline_days=2&chains=solana,bsc&title=…&event=…
// The server repeats the same validation in api/_lib/inputs.mjs. A custom input's count starts only with a
// POST from the Count button (app.js); a GET with these parameters continues a count the server holds.
const Inputs = (() => {
  const MAX_LIVE_DAYS = 7;
  const PARAMS = ["keywords", "start", "baseline_days", "chains", "title", "event"];

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(
      index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())),
    );
    return { defaultId: index.default, presets };
  }

  function validateCustom(values) {
    const keywords = String(values.keywords || "").split(",").map((k) => k.trim()).filter(Boolean);
    if (!keywords.length) throw new Error("Add at least one keyword.");
    if (keywords.length > 8) throw new Error("Use at most 8 keywords.");
    if (keywords.some((k) => k.length < 2 || k.length > 40)) throw new Error("Each keyword must be 2 to 40 characters.");
    const start = Date.parse(values.start);
    if (!Number.isFinite(start)) throw new Error("Pick a start date and time (UTC).");
    if (start > Date.now()) throw new Error("The start time is in the future.");
    if (start < Date.now() - MAX_LIVE_DAYS * 86_400_000) throw new Error(`The start must be within the last ${MAX_LIVE_DAYS} days for a live count.`);
    return keywords;
  }

  /** { query: URLSearchParams for /api/snapshot, presetId, presets } */
  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    if (params.get("keywords")) {
      const query = new URLSearchParams();
      PARAMS.forEach((name) => params.get(name) && query.set(name, params.get(name)));
      return { query, presetId: null, presets };
    }
    const wanted = params.get("preset");
    const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
    return { query: new URLSearchParams({ preset: preset.id }), presetId: preset.id, presets };
  }

  return { resolve, validateCustom };
})();
