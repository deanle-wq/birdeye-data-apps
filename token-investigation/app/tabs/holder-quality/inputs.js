"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?address=<mint>     any Solana token: the page scans it on load (the top 200 holders at most)
//   &depth=200          holders to scan: 100, 200, 500, 1000, 5000 or 10000 (deeper than 200: press Scan holders)
//   &chain=solana       the app's chain menu; this tab reads Solana tokens only and says so for any other chain
//   ?preset=wsol        one of presets/index.json: the page scans it on load
//   &sample=1           show the preset's saved sample instead of scanning
//   &tz=Europe/Paris    time zone printed on the certificate (default: the viewer's)
//   (nothing)           the default preset, with its saved sample and no API call
// The server repeats the address and depth checks in api/_lib/inputs.mjs.
const Inputs = (() => {
  const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const DEPTHS = [100, 200, 500, 1000, 5000, 10000];
  const DEFAULT_DEPTH = 200;

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(
      index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())),
    );
    return { defaultId: index.default, presets };
  }

  function isSolanaAddress(value) {
    return SOLANA_RX.test(String(value || "").trim());
  }

  function validateAddress(value) {
    const address = String(value || "").trim();
    if (!address) throw new Error("Enter a Solana token address.");
    if (!isSolanaAddress(address)) throw new Error(`"${address.slice(0, 50)}" is not a Solana token address (base58, 32 to 44 characters).`);
    return address;
  }

  function validateDepth(value, fallback = DEFAULT_DEPTH) {
    if (value === null || value === undefined || value === "") return fallback;
    const depth = Number(value);
    if (!DEPTHS.includes(depth)) throw new Error(`Depth must be one of ${DEPTHS.join(", ")}.`);
    return depth;
  }

  // Returns the zone when the browser knows it, otherwise null (the viewer's own zone is used).
  function validateTimeZone(value) {
    if (!value) return null;
    try {
      new Intl.DateTimeFormat("en-GB", { timeZone: value });
      return value;
    } catch {
      return null;
    }
  }

  function fromPreset(preset, depth) {
    return { address: preset.inputs.address, depth: depth ?? preset.inputs.depth ?? DEFAULT_DEPTH, presetId: preset.id };
  }

  async function resolve() {
    const params = new URLSearchParams(window.location.search);
    const { defaultId, presets } = await loadPresets();
    const tzParam = params.get("tz");
    const timeZone = validateTimeZone(tzParam);
    const warning = tzParam && !timeZone ? `Unknown time zone "${tzParam.slice(0, 40)}"; using your own.` : null;
    const base = { presets, timeZone, warning };

    // The app's chain menu passes ?chain=. .sol domains are Solana names, so other chains are refused plainly.
    const chain = String(params.get("chain") || "").trim().toLowerCase();
    if (chain && chain !== "solana") {
      return {
        ...base,
        config: null,
        label: "Solana tokens only",
        error: `Holder quality reads Solana tokens only: it counts holders that own .sol domains. The chain chosen is ${chain.slice(0, 20)}. Pick solana in the chain menu, or open Profile, Early buyers or Top traders for this token.`,
        raw: params.get("address") || "",
      };
    }

    let depth;
    try {
      depth = params.has("depth") ? validateDepth(params.get("depth")) : undefined;
    } catch (problem) {
      return { ...base, config: null, error: problem.message, raw: params.get("address") || "" };
    }

    const rawAddress = params.get("address");
    if (rawAddress !== null) {
      let address;
      try {
        address = validateAddress(rawAddress);
      } catch (problem) {
        return { ...base, config: null, error: problem.message, raw: rawAddress };
      }
      const preset = presets.find((p) => p.inputs.address === address);
      return { ...base, config: { address, depth: depth ?? preset?.inputs.depth ?? DEFAULT_DEPTH, presetId: preset?.id || null }, run: "live" };
    }

    const wanted = params.get("preset");
    const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
    const unknown = wanted && preset.id !== wanted ? `No preset called "${wanted.slice(0, 40)}"; showing ${preset.label}.` : null;
    const run = wanted && !unknown && params.get("sample") !== "1" ? "live" : "sample";
    return { ...base, warning: warning || unknown, config: fromPreset(preset, depth), run };
  }

  return { resolve, validateAddress, validateDepth, isSolanaAddress, DEPTHS, DEFAULT_DEPTH };
})();
