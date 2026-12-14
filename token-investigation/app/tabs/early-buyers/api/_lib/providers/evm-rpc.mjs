// Optional provider: an EVM JSON-RPC node, as in the source tool (TCC Wallet Watch read
// the BNB Chain RPC for Transfer logs and balanceOf). Two jobs here:
//   balances()   balanceOf for every early buyer at the latest block (Birdeye has no
//                per-wallet token balance on EVM chains), so "still holds?" is exact;
//   earlyBuys()  a Transfer-log scan from the creation block, used only when Birdeye's
//                trade list has no buys in the window.
// Every function returns null when the provider is off (EVM_RPC=0), the chain has no
// RPC, or the node fails; the tab then shows balances as unknown.
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ZERO = "0x0000000000000000000000000000000000000000";
const CHUNK = 4999; // blocks per eth_getLogs (the source's CHUNK)
const MAX_CHUNKS = 6;
const MAX_CODE_CHECKS = 300;

// Public fallbacks per chain (BSC ones from the source); a private URL in the env goes first.
const PUBLIC_RPCS = {
  bsc: ["https://rpc-bsc.48.club", "https://bsc-dataseed.bnbchain.org"],
  base: ["https://mainnet.base.org"],
  ethereum: ["https://ethereum-rpc.publicnode.com"],
};
const ENV_KEYS = { bsc: "BSC_RPC_URL", base: "BASE_RPC_URL", ethereum: "ETH_RPC_URL" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => `0x${n.toString(16)}`;
const pad = (a) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
const unpad = (t) => `0x${t.slice(26)}`.toLowerCase();
const units = (raw, decimals) => Number(BigInt(!raw || raw === "0x" ? "0x0" : raw)) / 10 ** (Number(decimals) || 18);

export function urls(chain) {
  const own = process.env[ENV_KEYS[chain]];
  return [...(own ? [own] : []), ...(PUBLIC_RPCS[chain] || [])];
}

export function enabled(chain) {
  return process.env.EVM_RPC !== "0" && urls(chain).length > 0;
}

// The source's rpc(): each URL in turn, three tries, backs off on 429 and rate-limit errors.
export async function rpc(chain, method, params) {
  let last = null;
  for (const url of urls(chain)) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: AbortSignal.timeout(20_000),
        });
        if (res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
        const body = await res.json();
        if (body.error) {
          last = new Error(`${method}: ${body.error.message}`);
          if (body.error.code === -32005 || /limit|rate|too many/i.test(body.error.message || "")) { await sleep(2000 * (attempt + 1)); continue; }
          break;
        }
        return body.result;
      } catch (error) {
        last = error;
        await sleep(400 * (attempt + 1));
      }
    }
  }
  throw last || new Error(`${method} failed`);
}

// The source's rpcBatch(): one JSON-RPC batch on the private URL, else groups of 6 single calls.
async function rpcBatch(chain, calls) {
  if (!calls.length) return [];
  const own = process.env[ENV_KEYS[chain]];
  if (own) {
    try {
      const res = await fetch(own, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: "2.0", id, method, params }))),
        signal: AbortSignal.timeout(20_000),
      });
      const body = await res.json();
      if (Array.isArray(body) && body.every((r) => "result" in r)) {
        const out = [];
        for (const r of body) out[r.id] = r.result;
        return out;
      }
    } catch { /* fall through to single calls */ }
  }
  const out = [];
  for (let i = 0; i < calls.length; i += 6) out.push(...(await Promise.all(calls.slice(i, i + 6).map(([m, p]) => rpc(chain, m, p)))));
  return out;
}

/** { wallet: balance } at the latest block, or null. */
export async function balances(chain, token, wallets, decimals) {
  if (!enabled(chain) || !wallets.length) return null;
  try {
    const raw = await rpcBatch(chain, wallets.map((a) => ["eth_call", [{ to: token, data: `0x70a08231${pad(a).slice(2)}` }, "latest"]]));
    return Object.fromEntries(wallets.map((a, i) => [a, units(raw[i], decimals)]));
  } catch {
    return null;
  }
}

// A contract sends (pool, bonding curve, router or the token itself); a wallet receives.
// EIP-7702 delegated accounts (code 0xef0100…) count as wallets.
const isContract = (code) => Boolean(code) && code !== "0x" && !code.startsWith("0xef0100");

/** Buys from Transfer logs between the creation block and `untilTs`, or null. */
export async function earlyBuys(chain, token, { fromBlock, untilTs, decimals }) {
  if (!enabled(chain) || !fromBlock) return null;
  try {
    const head = Number(await rpc(chain, "eth_blockNumber", []));
    const logs = [];
    let block = fromBlock;
    for (let i = 0; i < MAX_CHUNKS && block <= head; i++) {
      const end = Math.min(head, block + CHUNK - 1);
      const part = await rpc(chain, "eth_getLogs", [{ address: token, fromBlock: hex(block), toBlock: hex(end), topics: [TRANSFER] }]);
      for (const l of part) {
        logs.push({ b: Number(l.blockNumber), ts: l.blockTimestamp ? Number(l.blockTimestamp) : null, tx: l.transactionHash, li: Number(l.logIndex), from: unpad(l.topics[1]), to: unpad(l.topics[2]), raw: l.data });
      }
      const last = logs[logs.length - 1];
      if (last && !last.ts) last.ts = Number((await rpc(chain, "eth_getBlockByNumber", [hex(last.b), false])).timestamp);
      if (last && last.ts > untilTs) break;
      block = end + 1;
    }
    const blockTs = new Map(logs.filter((l) => l.ts).map((l) => [l.b, l.ts]));
    for (const b of [...new Set(logs.filter((l) => !l.ts).map((l) => l.b))].slice(0, 50)) {
      blockTs.set(b, Number((await rpc(chain, "eth_getBlockByNumber", [hex(b), false])).timestamp));
    }
    const inWindow = logs.map((l) => ({ ...l, ts: l.ts ?? blockTs.get(l.b) ?? null })).filter((l) => l.ts !== null && l.ts <= untilTs && l.from !== ZERO && l.to !== ZERO);
    const addresses = [...new Set(inWindow.flatMap((l) => [l.from, l.to]))].slice(0, MAX_CODE_CHECKS);
    const codes = await rpcBatch(chain, addresses.map((a) => ["eth_getCode", [a, "latest"]]));
    const code = new Map(addresses.map((a, i) => [a, codes[i]]));
    return inWindow
      .filter((l) => code.has(l.from) && code.has(l.to) && isContract(code.get(l.from)) && !isContract(code.get(l.to)))
      .map((l) => ({ owner: l.to, ts: l.ts, block: l.b, tx: l.tx, li: l.li, amount: units(l.raw, decimals), usd: null, source: "transfer log", pool: l.from }));
  } catch {
    return null;
  }
}
