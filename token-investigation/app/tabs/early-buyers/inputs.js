"use strict";
// Reads the inputs from the URL or a preset, validates them and applies defaults.
//   ?address=<token>       any token (the shell passes its token here)
//   &chain=bsc             solana (default), bsc, base, ethereum
//   &mode=minutes|wallets  first N minutes after creation, or the first N wallets
//   &n=5                   minutes 1-60 (default 5) or wallets 1-100 (default 20)
//   &from=<unix|ISO>       optional window start (default: the token's creation)
//   ?preset=tcc            one of presets/index.json
// The server repeats every check in api/_lib/inputs.mjs.
const Inputs = (() => {
  const CHAINS = ["solana", "bsc", "base", "ethereum"];
  const DEFAULT_CHAIN = "solana";
  const MODES = ["minutes", "wallets"];
  const LIMITS = { minutes: { min: 1, max: 60, default: 5 }, wallets: { min: 1, max: 100, default: 20 } };
  const RULES = {
    solana: { rx: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/, hint: "base58, 32 to 44 characters" },
    evm: { rx: /^0x[0-9a-fA-F]{40}$/, hint: "0x and 40 hex characters" },
  };

  function validateChain(value) {
    const chain = String(value ?? "").trim().toLowerCase();
    if (!chain) return DEFAULT_CHAIN;
    if (!CHAINS.includes(chain)) throw new Error(`Early buyers covers ${CHAINS.join(", ")} tokens; the chain chosen is ${chain.slice(0, 20)}. Pick one of those in the chain menu, or open Profile or Top traders for this token.`);
    return chain;
  }

  function validateAddress(value, chain = DEFAULT_CHAIN) {
    const address = String(value ?? "").trim();
    if (!address) throw new Error("Enter a token address.");
    const rule = chain === "solana" ? RULES.solana : RULES.evm;
    if (!rule.rx.test(address)) throw new Error(`"${address.slice(0, 50)}" is not a ${chain} token address (${rule.hint}).${chain === "solana" && RULES.evm.rx.test(address) ? " For an 0x token, pick its chain in the Chain menu." : chain !== "solana" && RULES.solana.rx.test(address) ? " For a Solana token, pick solana in the Chain menu." : ""}`);
    return chain === "solana" ? address : address.toLowerCase();
  }

  function validateMode(value) {
    const mode = String(value ?? "").trim().toLowerCase();
    if (!mode) return "minutes";
    if (!MODES.includes(mode)) throw new Error('Mode must be "minutes" (first N minutes) or "wallets" (first N wallets).');
    return mode;
  }

  function validateN(value, mode = "minutes") {
    const limit = LIMITS[mode];
    if (value === null || value === undefined || String(value).trim() === "") return limit.default;
    const n = Number(value);
    if (!Number.isInteger(n) || n < limit.min || n > limit.max) throw new Error(`N must be a whole number of ${mode} from ${limit.min} to ${limit.max}.`);
    return n;
  }

  function validateFrom(value) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    const seconds = /^\d{9,11}$/.test(text) ? Number(text) : Math.floor(Date.parse(text) / 1000);
    if (!Number.isFinite(seconds) || seconds < 1420070400 || seconds > Date.now() / 1000) throw new Error(`"${text.slice(0, 30)}" is not a start time (unix seconds or an ISO date, in the past).`);
    return seconds;
  }

  function validate(raw) {
    const chain = validateChain(raw.chain);
    const mode = validateMode(raw.mode);
    return { address: validateAddress(raw.address, chain), chain, mode, n: validateN(raw.n, mode), from: validateFrom(raw.from) };
  }

  async function loadPresets() {
    const index = await fetch("presets/index.json", { cache: "no-store" }).then((r) => r.json());
    const presets = await Promise.all(index.presets.map((id) => fetch(`presets/${id}.json`, { cache: "no-store" }).then((r) => r.json())));
    return { defaultId: index.default, presets };
  }

  async function resolve(search = window.location.search) {
    const params = new URLSearchParams(search);
    const { defaultId, presets } = await loadPresets();
    const get = (k) => (params.has(k) ? params.get(k) : undefined);
    try {
      if (params.has("address")) {
        const config = validate({ address: get("address"), chain: get("chain"), mode: get("mode"), n: get("n"), from: get("from") });
        const preset = presets.find((p) => p.inputs.address.toLowerCase() === config.address.toLowerCase());
        return { presets, config: { ...config, presetId: preset?.id || null } };
      }
      const wanted = params.get("preset");
      const preset = presets.find((p) => p.id === wanted) || presets.find((p) => p.id === defaultId) || presets[0];
      const warning = wanted && preset.id !== wanted ? `No preset called "${wanted.slice(0, 40)}"; showing ${preset.label}.` : null;
      const i = preset.inputs;
      const config = validate({ address: i.address, chain: i.chain, mode: get("mode") ?? i.mode, n: get("n") ?? (get("mode") ? undefined : i.n), from: get("from") ?? i.from });
      return { presets, warning, config: { ...config, presetId: preset.id } };
    } catch (problem) {
      return { presets, error: problem.message, raw: params.get("address") || "" };
    }
  }

  return { resolve, validate, validateChain, validateAddress, validateMode, validateN, validateFrom, CHAINS, LIMITS };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Inputs;
