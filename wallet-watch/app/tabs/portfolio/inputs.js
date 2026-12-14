"use strict";
// Reads the inputs from the URL, the form or a preset, and validates them.
//   ?preset=<id>                       one of presets/index.json
//   ?wallets=Alice:<address>,<address>  up to 20 wallets; a label before ":" is optional
//   &title=My%20wallets                 page title (optional)
// In the form, put one wallet per line: an address, with an optional label before or after it.
// The server twin (one address per call) is api/_lib/inputs.mjs.
const Inputs = (() => {
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const EVM_RX = /^0x[0-9a-fA-F]{40}$/;
  const FIND_RX = /(?<![0-9A-Za-z])(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?![0-9A-Za-z])/;
  const MAX_WALLETS = 20;
  const DEFAULT_TITLE = "Wallet portfolios";

  function kindOf(address) {
    if (SOLANA_RX.test(address)) return "solana";
    if (EVM_RX.test(address)) return "evm";
    return null;
  }

  function cleanLabel(text) {
    return String(text || "").replace(/^[\s:=,|\-–]+|[\s:=,|\-–]+$/g, "").replace(/\s+/g, " ").slice(0, 40);
  }

  /** Parse a wallet list: entries split by new lines or commas; each holds one address and an optional label. */
  function parseWallets(text) {
    const wallets = [];
    const problems = [];
    const seen = new Set();
    const entries = String(text || "").split(/[\n,;]+/).map((entry) => entry.trim()).filter(Boolean);
    for (const entry of entries) {
      const match = entry.match(FIND_RX);
      if (!match) {
        problems.push(`"${entry.slice(0, 40)}" has no Solana or 0x wallet address.`);
        continue;
      }
      const address = match[0];
      const key = address.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      wallets.push({ label: cleanLabel(entry.replace(address, " ")), address, kind: kindOf(address) });
    }
    if (wallets.length > MAX_WALLETS) {
      problems.push(`Up to ${MAX_WALLETS} wallets per view; the first ${MAX_WALLETS} are shown.`);
      wallets.length = MAX_WALLETS;
    }
    return { wallets, problems };
  }

  /** The form's text for a wallet list (one per line, label first). */
  function toText(wallets) {
    return wallets.map((w) => (w.label ? `${w.label} ${w.address}` : w.address)).join("\n");
  }

  /** The ?wallets= value for a wallet list. */
  function toParam(wallets) {
    return wallets.map((w) => (w.label ? `${w.label.replace(/[,:]/g, " ")}:${w.address}` : w.address)).join(",");
  }

  // A preset's title names its own wallets. Left in the form, or carried in a link, with other wallets it is dropped.
  const idsOf = (wallets) => wallets.map((w) => (kindOf(w.address) === "evm" ? w.address.toLowerCase() : w.address)).sort().join(",");
  function ownTitle(title, wallets, presets) {
    const borrowed = presets?.some((p) => p.inputs.title === title && idsOf(p.inputs.wallets) !== idsOf(wallets));
    return borrowed ? DEFAULT_TITLE : title;
  }

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  function fromPreset(preset) {
    const { wallets } = parseWallets(toText(preset.inputs.wallets));
    return {
      presetId: preset.id,
      title: preset.inputs.title || DEFAULT_TITLE,
      eyebrow: preset.display?.eyebrow || "",
      lede: preset.display?.lede || "",
      wallets,
      problems: [],
    };
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const raw = params.get("wallets");
    if (raw !== null) {
      const { wallets, problems } = parseWallets(raw);
      const title = ownTitle(String(params.get("title") || "").replace(/\s+/g, " ").trim().slice(0, 80) || DEFAULT_TITLE, wallets, presets);
      return { config: { presetId: null, title, eyebrow: "", lede: "", wallets, problems, raw }, presets };
    }
    const preset = presets.find((p) => p.id === params.get("preset")) || presets.find((p) => p.id === defaultId) || presets[0];
    return { config: fromPreset(preset), presets };
  }

  return { resolve, parseWallets, ownTitle, toText, toParam, fromPreset, kindOf, MAX_WALLETS, DEFAULT_TITLE };
})();

if (typeof module !== "undefined") module.exports = Inputs;
