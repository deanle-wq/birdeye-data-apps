"use strict";
// Reads the inputs from the URL, the form or a preset, and validates them.
//   ?preset=<id>                  one of presets/index.json
//   ?wallet=<address>             a Solana wallet (one: of a pasted list, the first is read and the page says so)
//   &direction=out                out (default), in, both
//   &token=SOL                    optional: a token mint, or SOL (native SOL and wrapped SOL)
//   &hours=24                     window, 1 to 2160 hours (default 24)
//   &destination=Kraken           optional: a Solana address or a Birdeye label name; turns on the clock
//   &gap=24                       clock: transfers closer than this many hours are one batch (default 24)
//   &exclude=Binance              optional: a Birdeye entity whose wallets count as the wallet's own
//   &title=My%20wallet            page title (optional)
// The server twin is api/_lib/inputs.mjs.
const Inputs = (() => {
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const EVM_RX = /^0x[0-9a-fA-F]{40}$/;
  const ENTITY_RX = /^[A-Za-z0-9][A-Za-z0-9 .&'-]{1,39}$/;
  const DIRECTIONS = ["out", "in", "both"];
  const DIRECTION_NAMES = { out: "Out", in: "In", both: "In and out" };
  const MAX_HOURS = 2160;
  const MAX_GAP_HOURS = 720;

  function shortAddress(address) {
    const text = String(address || "");
    return text.length > 14 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
  }

  function intIn(value, fallback, min, max) {
    if (value === undefined || value === null || String(value).trim() === "") return fallback;
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  }

  // This tab reads one wallet. A pasted list ("Label:<address>, Label <address>, <address>") gives its first Solana address and a note.
  const FIND_RX = /(?<![0-9A-Za-z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9A-Za-z])/;
  function firstWallet(value) {
    const text = String(value || "").trim();
    const found = [...new Set(text.match(new RegExp(FIND_RX.source, "g")) || [])];
    if (!found.length) return { address: text.replace(/[\s,;]+$/, ""), note: "" };
    const pick = found.find((a) => SOLANA_RX.test(a)) || found[0];
    return { address: pick, note: found.length > 1 ? `This tab reads one Solana wallet at a time: it shows the first of the ${found.length} entered (${shortAddress(pick)}).` : "" };
  }

  const defaultTitle = (address) => `Wallet flow · ${shortAddress(address)}`;

  /** Validate raw values; returns { config } or { error }. */
  function build({ wallet, direction, token, hours, destination, gap, exclude, title }) {
    const { address, note } = firstWallet(wallet);
    if (!address) return { error: "Enter a Solana wallet address." };
    if (EVM_RX.test(address)) return { error: "This tab reads Solana wallets only: Birdeye's wallet transfer history covers Solana." };
    if (!SOLANA_RX.test(address)) return { error: `"${address.slice(0, 48)}" is not a Solana wallet address.` };
    const dir = String(direction || "out").trim().toLowerCase();
    if (!DIRECTIONS.includes(dir)) return { error: `Direction must be one of: ${DIRECTIONS.join(", ")}.` };
    let tok = String(token || "").trim();
    if (tok.toUpperCase() === "SOL") tok = "SOL";
    else if (tok && !SOLANA_RX.test(tok)) return { error: `Token filter "${tok.slice(0, 48)}" is not a Solana mint address (or SOL).` };
    const h = intIn(hours, 24, 1, MAX_HOURS);
    if (h === null) return { error: `Window must be a whole number of hours from 1 to ${MAX_HOURS} (90 days).` };
    const dest = String(destination || "").trim();
    if (dest && !SOLANA_RX.test(dest) && !ENTITY_RX.test(dest)) return { error: `Destination "${dest.slice(0, 48)}" must be a Solana address or a label name such as Kraken (2–40 letters, digits, spaces).` };
    if (dest && dir === "in") return { error: "The clock times transfers out to a destination: use direction out or both with a destination." };
    if (dest && dest === address) return { error: "The destination is the wallet itself." };
    const g = gap === undefined || gap === null || String(gap).trim() === "" ? 24 : Number(gap);
    if (!Number.isFinite(g) || g < 1 || g > MAX_GAP_HOURS) return { error: `Batch gap must be from 1 to ${MAX_GAP_HOURS} hours.` };
    const ex = String(exclude || "").trim();
    if (ex && !ENTITY_RX.test(ex)) return { error: `Own entity "${ex.slice(0, 48)}" must be a label name such as Binance (2–40 letters, digits, spaces).` };
    const cleanTitle = String(title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    return {
      config: {
        wallet: address,
        direction: dir,
        token: tok,
        hours: h,
        destination: dest,
        gap: g,
        exclude: ex,
        title: cleanTitle || defaultTitle(address),
        customTitle: Boolean(cleanTitle),
        note,
      },
    };
  }

  function apiQuery(config) {
    const params = new URLSearchParams({ wallet: config.wallet, direction: config.direction, hours: String(config.hours) });
    if (config.token) params.set("token", config.token);
    if (config.destination) {
      params.set("destination", config.destination);
      params.set("gap", String(config.gap));
    }
    if (config.exclude) params.set("exclude", config.exclude);
    return params;
  }

  function toSearch(config) {
    const params = apiQuery(config);
    if (config.direction === "out") params.delete("direction");
    if (config.hours === 24) params.delete("hours");
    if (config.gap === 24) params.delete("gap");
    if (config.customTitle) params.set("title", config.title);
    return `?${params}`;
  }

  // A preset's title names its own wallet, direction, token and destination ("... withdrawals", "... to Kraken").
  // Left in the form, or carried in a link, with another of these it is dropped.
  const TITLED = ["wallet", "direction", "token", "destination"];
  function ownTitle(config, presets) {
    if (!config?.customTitle || !presets?.some((p) => p.inputs.title === config.title && TITLED.some((k) => build(p.inputs).config?.[k] !== config[k]))) return config;
    return { ...config, title: defaultTitle(config.wallet), customTitle: false };
  }

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function fromPreset(preset) {
    const { config, error } = build(preset.inputs);
    if (error) return { config: null, error: `Preset ${preset.id}: ${error}` };
    return { config: { ...config, presetId: preset.id, eyebrow: preset.display?.eyebrow || "", lede: preset.display?.lede || "" } };
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    if (params.has("wallet")) {
      const raw = Object.fromEntries(["wallet", "direction", "token", "hours", "destination", "gap", "exclude", "title"].map((k) => [k, params.get(k) || ""]));
      const { config, error } = build(raw);
      return { config: config ? { ...ownTitle(config, presets), presetId: null, eyebrow: "", lede: "" } : null, error, raw, presets };
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { ...fromPreset(preset), presets };
  }

  return { resolve, build, ownTitle, apiQuery, toSearch, fromPreset, shortAddress, firstWallet, DIRECTIONS, DIRECTION_NAMES };
})();

if (typeof module !== "undefined") module.exports = Inputs;
