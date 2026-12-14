"use strict";
// Reads the radar input from the URL, validates it and builds the API query.
//   ?preset=solana                          the preset's saved snapshot
//   ?preset=solana&live=1                   the preset's inputs, built live
//   ?chain=solana&days=7                    the last 7 complete UTC days, plus today so far
//   ?chain=solana&from=2026-11-20&to=2026-11-26
// A live input in the URL only shows a build the server already has; the "Build live" button
// starts one (POST). The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  // Birdeye's meme list keeps about 30 days of launches, so a range starts at most 30 days back.
  const MEME_LIST_DAYS = 30;
  const DAY_MS = 86_400_000;
  const LIVE_PARAMS = ["chain", "days", "from", "to"];

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(
      index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())),
    );
    return { defaultId: index.default, presets };
  }

  const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
  const today0 = () => Math.floor(Date.now() / DAY_MS) * DAY_MS;

  /** The dates a range may use: from the meme list's earliest day to yesterday. */
  function bounds() {
    const t = today0();
    return { min: ymd(t - MEME_LIST_DAYS * DAY_MS), max: ymd(t - DAY_MS), today: ymd(t) };
  }

  function rangeFromDays(days) {
    const t = today0();
    return { from: ymd(t - Number(days || MEME_LIST_DAYS) * DAY_MS), to: ymd(t - DAY_MS) };
  }

  function validateRange(from, to) {
    const b = bounds();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "")) throw new Error("Pick a start date.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to || "")) throw new Error("Pick an end date.");
    if (to > b.today) throw new Error(`The end date cannot be after today (${b.today} UTC).`);
    if (from > b.max) throw new Error(`The range needs at least one complete UTC day: start on ${b.max} or earlier.`);
    if (from > to) throw new Error("The start date must be on or before the end date.");
    if (from < b.min) throw new Error(`Start on ${b.min} or later: Birdeye's meme list keeps about ${MEME_LIST_DAYS} days of launches.`);
  }

  /** { query: URLSearchParams for /api/radar, presetId, presets, form: { chain, from, to } } */
  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const live = LIVE_PARAMS.some((name) => params.get(name));
    if (live && !params.get("preset")) {
      const query = new URLSearchParams();
      LIVE_PARAMS.forEach((name) => params.get(name) && query.set(name, params.get(name)));
      const range = params.get("from") ? { from: params.get("from"), to: params.get("to") || bounds().max } : rangeFromDays(params.get("days"));
      const fallback = (presets.find((p) => p.id === defaultId) || presets[0]).inputs.chain;
      return { query, presetId: null, presets, form: { chain: params.get("chain") || fallback, ...range } };
    }
    const wanted = params.get("preset");
    const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
    const query = new URLSearchParams({ preset: preset.id });
    if (params.get("live")) query.set("live", "1");
    return { query, presetId: preset.id, presets, form: { chain: preset.inputs.chain, ...rangeFromDays(preset.inputs.days) } };
  }

  return { resolve, validateRange, bounds, rangeFromDays };
})();
