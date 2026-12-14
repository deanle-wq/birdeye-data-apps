// Optional provider: Robinhood's asset registry (no key), the canonical list of its stock tokens and
// tokenized ETFs. It decides membership for the deploy timeline: a token with a matching ticker but a
// different address is not a Robinhood stock token. Robinhood Chain only (chainId 4663).
// Returns null when turned off (ROBINHOOD_REGISTRY=0) or the call fails; the timeline is then hidden.

const REGISTRY_URL = "https://api.robinhood.com/rhj/assets";
const CHAIN_ID = 4663;
const TTL_MS = 10 * 60_000;
let cached = null;

export function enabled() {
  return !/^(0|false|off|no)$/i.test(String(process.env.ROBINHOOD_REGISTRY || ""));
}

/** @returns {Promise<{symbol, name, address, status, multiplier}[]|null>} */
export async function stockTokens() {
  if (!enabled()) return null;
  if (cached && Date.now() - cached.at < TTL_MS) return cached.rows;
  try {
    const response = await fetch(REGISTRY_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const payload = await response.json();
    const rows = [];
    for (const asset of payload?.assets || []) {
      for (const d of asset.deployments || []) {
        if (d.chainId !== CHAIN_ID || !d.contractAddress) continue;
        rows.push({
          symbol: asset.tokenSymbol || null,
          name: asset.tokenName || null,
          address: d.contractAddress,
          status: asset.status || null,
          multiplier: Number(asset.currentMultiplier) || null,
        });
      }
    }
    if (!rows.length) return null;
    cached = { at: Date.now(), rows };
    return rows;
  } catch {
    return null;
  }
}

export const source = REGISTRY_URL;
