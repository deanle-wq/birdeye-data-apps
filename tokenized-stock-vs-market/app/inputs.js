"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?token=0x…&chain=robinhood&ticker=NVDA   any stock token and its reference ticker
//   [&peers=chain:address,…|off] [&perp=xyz:NVDA] [&from=2026-11-06&to=2026-11-10] [&pool=0x…] [&marker=2026-11-08T20:12Z|label]
//   ?preset=nvda-weekend                     one of presets/index.json (other URL values override it)
//   (nothing)                                the default preset
// The server repeats the same validation in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["robinhood", "solana", "ethereum", "arbitrum", "base", "bsc"];
  const DEFAULT_CHAIN = "robinhood";
  const KEYS = ["token", "chain", "ticker", "peers", "perp", "pool", "from", "to", "marker"];
  const PERP_RX = /^([a-z0-9]{1,10}:)?[A-Za-z0-9]{1,15}$/;
  const MAX_DAYS = 60;
  const EVM_RX = /^0x[a-fA-F0-9]{40}$/;
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const TICKER_RX = /^\^?[A-Z][A-Z0-9.=-]{0,11}$/;
  const MAX_PEERS = 4;
  const DATE_RX = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function address(value, chain, what = "token") {
    const text = String(value || "").trim();
    if (!text) throw new Error(`Enter a ${what} address.`);
    const ok = chain === "solana" ? SOLANA_RX.test(text) : EVM_RX.test(text);
    if (!ok) throw new Error(chain === "solana" ? `"${text.slice(0, 50)}" is not a Solana ${what} address.` : `"${text.slice(0, 50)}" is not a ${chain} ${what} address (0x followed by 40 hex characters).`);
    return text;
  }

  function time(value, name) {
    const text = String(value || "").trim();
    if (!DATE_RX.test(text)) throw new Error(`"${text.slice(0, 30)}" is not a date for ${name} (use 2026-11-06 or 2026-11-06T09:00:00Z).`);
    const ms = Date.parse(text.length === 10 ? `${text}T00:00:00Z` : /Z|[+-]\d{2}:\d{2}$/.test(text) ? text : `${text}Z`);
    if (!Number.isFinite(ms)) throw new Error(`"${text.slice(0, 30)}" is not a real date for ${name}.`);
    return ms;
  }

  /** Same rules as the server's parse(); returns the cleaned raw values to send to the API. */
  function validate(raw) {
    const chain = String(raw.chain || DEFAULT_CHAIN).trim().toLowerCase();
    if (!CHAINS.includes(chain)) throw new Error(`"${chain.slice(0, 20)}" is not a supported chain.`);
    const token = address(raw.token, chain);
    const ticker = String(raw.ticker || "").trim().toUpperCase();
    if (!ticker) throw new Error("Enter the reference stock ticker, for example NVDA.");
    if (!TICKER_RX.test(ticker)) throw new Error(`"${ticker.slice(0, 20)}" is not a stock ticker (letters, digits, "." or "-", up to 12 characters).`);
    const peers = String(raw.peers ?? "").trim();
    if (peers && !/^(off|none|0)$/i.test(peers)) {
      const items = peers.split(/[\s,]+/).filter(Boolean);
      if (items.length > MAX_PEERS) throw new Error(`List at most ${MAX_PEERS} peer tokens.`);
      items.forEach((item) => {
        const [c, a] = item.split(":");
        const id = String(c || "").toLowerCase();
        if (!CHAINS.includes(id)) throw new Error(`"${item.slice(0, 50)}" is not chain:address (chains: ${CHAINS.join(", ")}).`);
        address(a, id, "peer token");
      });
    }
    const perp = String(raw.perp ?? "").trim();
    if (perp && !/^(off|none|0)$/i.test(perp) && !PERP_RX.test(perp)) throw new Error(`"${perp.slice(0, 30)}" is not a Hyperliquid market name (like xyz:NVDA).`);
    const pool = String(raw.pool || "").trim();
    if (pool) address(pool, chain, "pool");
    const now = Date.now();
    const toMs = raw.to ? Math.min(time(raw.to, "to"), now) : now;
    const fromMs = raw.from ? time(raw.from, "from") : toMs - 4 * 86400_000;
    if (fromMs >= now) throw new Error("The window starts in the future.");
    if (fromMs >= toMs) throw new Error("The window's start must be before its end.");
    if (toMs - fromMs > MAX_DAYS * 86400_000) throw new Error(`The window is longer than ${MAX_DAYS} days. Pick a shorter range.`);
    const marker = String(raw.marker || "").trim();
    if (marker) time(marker.split("|")[0], "marker");
    return { token, chain, ticker, peers, perp, pool, from: String(raw.from || "").trim(), to: String(raw.to || "").trim(), marker };
  }

  const fromUrl = (params) => Object.fromEntries(KEYS.filter((k) => params.has(k)).map((k) => [k, params.get(k)]));

  /**
   * A preset's inputs under the URL's. The preset's title, note, marker and pool tell its own token's story,
   * so they apply only while the URL keeps that token: another token (or chain) drops them, and another
   * ticker drops the title, the note and the preset's peers (which are then found by the new ticker).
   */
  function applyPreset(preset, url) {
    if (!preset) return { raw: { ...url }, display: {}, presetId: null };
    const p = preset.inputs || {};
    const differs = (k, norm) => k in url && norm(url[k]) !== norm(p[k] ?? "");
    const lower = (v) => String(v || "").trim().toLowerCase();
    const upper = (v) => String(v || "").trim().toUpperCase();
    const otherToken = differs("token", lower) || differs("chain", lower);
    const otherTicker = differs("ticker", upper);
    const raw = { ...p, ...url };
    if (otherToken) {
      if (!("pool" in url)) delete raw.pool;
      if (!("marker" in url)) delete raw.marker;
    }
    if (otherTicker && !("peers" in url)) delete raw.peers;
    if (otherTicker && !("perp" in url)) delete raw.perp;
    const own = !otherToken && !otherTicker;
    return { raw, display: own ? preset.display || {} : {}, presetId: own ? preset.id : null };
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const url = fromUrl(params);
    const preset = params.has("token") && !params.has("preset")
      ? null
      : presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    const { raw, display, presetId } = applyPreset(preset, url);
    try {
      return { config: { ...validate(raw), display, presetId }, presets, raw };
    } catch (problem) {
      return { config: null, presets, error: problem.message, raw };
    }
  }

  const toQuery = (config) => new URLSearchParams(Object.entries(config).filter(([k, v]) => KEYS.includes(k) && v)).toString();

  return { CHAINS, DEFAULT_CHAIN, KEYS, resolve, validate, toQuery, applyPreset };
})();
