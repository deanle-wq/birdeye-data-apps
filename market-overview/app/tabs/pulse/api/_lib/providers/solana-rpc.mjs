// Optional provider: a Solana JSON-RPC for the two live parts of the source (heartbeat and supply feed). Birdeye has no
// per-slot compute or confirmed-supply stream, so these stay on RPC as in the original. SOLANA_RPC_URL is tried first,
// then the public endpoints; when all fail the routes answer 503 and the cards say the RPC is stale.

const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const CACHE_WINDOW_MS = 2_500;
const ADDRESS_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function rpcUrls() {
  return [process.env.SOLANA_RPC_URL, "https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"].filter(Boolean);
}

export function decodeBase58(value) {
  const bytes = [0];
  for (const ch of value) {
    let carry = BASE58.indexOf(ch);
    if (carry < 0) throw new Error("Invalid base58 instruction data");
    for (let i = 0; i < bytes.length; i += 1) {
      const next = bytes[i] * 58 + carry;
      bytes[i] = next & 0xff;
      carry = next >> 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  for (let i = 0; i < value.length - 1 && value[i] === "1"; i += 1) bytes.push(0);
  return Uint8Array.from(bytes.reverse());
}

/** The SetComputeUnitLimit value (instruction tag 2, u32 little-endian) of a parsed instruction list, or null. */
export function computeUnitLimit(instructions) {
  for (const ix of instructions || []) {
    if (ix.programId !== COMPUTE_BUDGET_PROGRAM || typeof ix.data !== "string") continue;
    const bytes = decodeBase58(ix.data);
    if (bytes[0] === 2 && bytes.byteLength >= 5) return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1, true);
  }
  return null;
}

async function rpc(payload, timeout = 8_000) {
  const failures = [];
  for (const endpoint of rpcUrls()) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(payload),
        cache: "no-store",
        signal: AbortSignal.timeout(timeout),
      });
      if (response.ok) return await response.json();
      failures.push(`${new URL(endpoint).hostname} HTTP ${response.status}`);
    } catch (error) {
      failures.push(`${new URL(endpoint).hostname} ${error?.name === "TimeoutError" ? "timed out" : "unreachable"}`);
    }
  }
  throw new Error(`Solana RPC failed: ${failures.join(" | ")}`);
}

let cached;

/** Source /api/heartbeat: a recent successful transaction that set a compute-unit limit, with consumed CU. */
export async function heartbeat(exclude = null) {
  const now = Date.now();
  if (cached && cached.expiresAt > now && cached.reading.signature !== exclude) return cached.reading;
  const list = await rpc({ jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [COMPUTE_BUDGET_PROGRAM, { commitment: "confirmed", limit: 8 }] });
  if (!list.result) throw new Error(list.error?.message || "No recent signatures returned");
  const signatures = list.result.filter((e) => e.err == null && typeof e.signature === "string" && e.signature !== exclude).slice(0, 6);
  if (!signatures.length) throw new Error("No successful signatures returned");
  const start = Math.floor(now / 5_000) % signatures.length;
  const ordered = [...signatures.slice(start), ...signatures.slice(0, start)];
  for (const entry of ordered.slice(0, 3)) {
    const res = await rpc({ jsonrpc: "2.0", id: 10, method: "getTransaction", params: [entry.signature, { commitment: "confirmed", encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }] });
    const t = res.result, meta = t?.meta, instructions = t?.transaction?.message?.instructions;
    if (!t || !meta || meta.err != null || typeof meta.computeUnitsConsumed !== "number" || !Array.isArray(instructions)) continue;
    const limit = computeUnitLimit(instructions);
    if (!limit) continue;
    const reading = {
      blockTimeUtc: typeof t.blockTime === "number" ? new Date(t.blockTime * 1000).toISOString() : null,
      computeConsumed: meta.computeUnitsConsumed,
      computeLimit: limit,
      costEstimate: typeof meta.costUnits === "number" ? meta.costUnits : meta.computeUnitsConsumed,
      instructionCount: instructions.length,
      sampledAtUtc: new Date(now).toISOString(),
      signature: t.transaction.signatures?.[0] || entry.signature,
      slot: t.slot,
      source: "solana_rpc",
    };
    cached = { expiresAt: now + CACHE_WINDOW_MS, reading };
    return reading;
  }
  throw new Error("No usable compute samples returned");
}

/** Source /api/mint-supply: confirmed supply per mint in one JSON-RPC batch. */
export async function supplies(mints) {
  if (!mints.length || mints.some((m) => !ADDRESS_RX.test(m))) throw new Error("Mint list is invalid");
  const payload = await rpc(mints.map((mint, i) => ({ jsonrpc: "2.0", id: i + 1, method: "getTokenSupply", params: [mint, { commitment: "confirmed" }] })));
  if (!Array.isArray(payload)) throw new Error("The RPC returned a non-batch response");
  const byId = new Map(payload.map((item) => [item.id, item]));
  const items = mints.map((mint, i) => {
    const r = byId.get(i + 1)?.result;
    const v = r?.value;
    if (!r || typeof v?.amount !== "string" || !/^\d+$/.test(v.amount) || !Number.isInteger(v.decimals)) return null;
    return { mint, amount: v.amount, decimals: v.decimals, uiAmountString: v.uiAmountString ?? null, slot: r.context?.slot ?? null };
  }).filter(Boolean);
  if (!items.length) throw new Error("The RPC returned no supply for these mints");
  return { items, sampledAtUtc: new Date().toISOString(), slot: Math.max(...items.map((i) => i.slot || 0)), source: "solana_rpc" };
}
