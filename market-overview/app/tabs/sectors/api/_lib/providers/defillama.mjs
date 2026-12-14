// Optional provider: DefiLlama protocol revenue (no key). Birdeye has no protocol revenue, so the revenue column and
// the revenue total come from here. Each slug's summary names the protocol's token (`address`, "chain:address"),
// which is how revenue finds its row. Returns null when turned off (DEFILLAMA=0) or when no slug is asked for;
// a slug DefiLlama does not track comes back with an `error`, and the board still renders from Birdeye.

const BASE = "https://api.llama.fi/summary/fees/";
const TIMEOUT_MS = 8_000;

export function enabled() {
  return !/^(0|false|off|no)$/i.test(String(process.env.DEFILLAMA || ""));
}

/** "solana:Mint…" or "0x…" (DefiLlama's default chain is Ethereum) → { chain, address }. */
export function parseAddress(value) {
  if (!value || typeof value !== "string" || value === "-") return null;
  const i = value.indexOf(":");
  return i === -1 ? { chain: "ethereum", address: value } : { chain: value.slice(0, i).toLowerCase(), address: value.slice(i + 1) };
}

async function one(slug) {
  try {
    const response = await fetch(`${BASE}${encodeURIComponent(slug)}?dataType=dailyRevenue&excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { slug, error: response.status === 400 || response.status === 404 ? "DefiLlama does not track revenue for this protocol." : `DefiLlama answered ${response.status}.` };
    const d = await response.json();
    const token = parseAddress(d.address);
    return {
      slug,
      name: d.displayName || d.name || slug,
      token_chain: token?.chain ?? null,
      token_address: token?.address ?? null,
      total24h: Number(d.total24h) || 0,
      total7d: Number(d.total7d) || 0,
      total30d: Number(d.total30d) || 0,
      url: `https://defillama.com/protocol/${encodeURIComponent(slug)}`,
    };
  } catch (error) {
    return { slug, error: error?.name === "TimeoutError" ? "DefiLlama did not answer in time." : "Could not reach DefiLlama." };
  }
}

/** @returns {Promise<Array<object>|null>} one entry per slug, in input order */
export async function revenue(slugs) {
  if (!enabled() || !slugs?.length) return null;
  return Promise.all(slugs.map(one));
}
