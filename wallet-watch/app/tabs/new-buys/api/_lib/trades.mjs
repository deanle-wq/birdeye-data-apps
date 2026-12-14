// A wallet's swaps from Birdeye /trader/txs/seek_by_time, classified into buys and sells.
// Engine: an earlier Birdeye Data tool (_page, fetch_wallet, classify),
// one Birdeye call per wallet in place of the FOMO radar's third-party activity feed.
import { birdeye } from "./birdeye.mjs";

export const PAGE_SIZE = 100; // seek_by_time page maximum (source TX_LIMIT)
export const MAX_PAGES = 5; // first page + 4 deep pages (source DEEP_PAGE_MAX = 4)

// Receiving one of these is not "buying a token": they are the other leg of a swap.
// Solana list from the source; EVM lists added for 0x wallets (wrapped native + main stablecoins).
const QUOTES = {
  solana: [
    "So11111111111111111111111111111111111111112", // WSOL
    "So11111111111111111111111111111111111111111", // SOL
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
    "27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4", // JLP
    "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v", // jupSOL
    "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
    "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // jitoSOL
    "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB", // USD1
  ],
  bsc: [
    "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", // WBNB
    "0x55d398326f99059fF775485246999027B3197955", // USDT
    "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", // USDC
    "0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56", // BUSD
    "0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d", // USD1
    "0x0000000000000000000000000000000000000000", // native
    "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", // native
  ],
  base: [
    "0x4200000000000000000000000000000000000006", // WETH
    "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", // USDC
    "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", // USDbC
    "0x0000000000000000000000000000000000000000",
    "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
  ],
  ethereum: [
    "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
    "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", // USDC
    "0xdAC17F958D2ee523a2206206994597C13D831ec7", // USDT
    "0x6B175474E89094C44Da98b954EedeAC495271d0F", // DAI
    "0x0000000000000000000000000000000000000000",
    "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
  ],
};
const QUOTE_SETS = Object.fromEntries(Object.entries(QUOTES).map(([chain, list]) => [chain, new Set(list.map((a) => a.toLowerCase()))]));

export const keyOf = (address) => String(address || "").toLowerCase();
export const isQuote = (chain, address) => Boolean(QUOTE_SETS[chain]?.has(keyOf(address)));

export function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Every swap of one wallet since `after` (unix seconds), paging only when the window overflows one page.
 * The endpoint takes one time bound: `after_time` pages oldest first (the source's choice: entry order survives the cap),
 * `before_time` pages newest first (the newest swaps survive the cap). `newestFirst` picks the second.
 */
export async function walletSwaps(address, chain, after, { maxPages = MAX_PAGES, newestFirst = false, now = Math.floor(Date.now() / 1000) } = {}) {
  const items = [];
  let calls = 0;
  let truncated = false;
  for (let page = 0; page < maxPages; page += 1) {
    const data = await birdeye("/trader/txs/seek_by_time", {
      address,
      tx_type: "swap",
      ...(newestFirst ? { before_time: now } : { after_time: after }),
      offset: page * PAGE_SIZE,
      limit: PAGE_SIZE,
    }, { chain });
    calls += 1;
    const rows = Array.isArray(data.items) ? data.items : [];
    items.push(...rows);
    const hasNext = Boolean(data.has_next ?? data.hasNext ?? rows.length === PAGE_SIZE);
    if (!hasNext || rows.length < PAGE_SIZE) break;
    if (newestFirst && rows.some((row) => Number(row.block_unix_time || 0) < after)) break; // reached the window start
    if (page === maxPages - 1) truncated = true;
  }
  return { items: items.filter((row) => Number(row.block_unix_time || 0) >= after), calls, truncated };
}

/**
 * One swap against a quote asset → { side, token, usd, price, qty, ts, tx }.
 * The leg with type_swap "to" is what the wallet received. Token-to-token swaps and legs under `minUsd` are skipped.
 */
export function classify(tx, chain, minUsd = 0) {
  const base = tx?.base || {};
  const quote = tx?.quote || {};
  if (!base.address || !quote.address) return null;
  const usd = Math.abs(finite(tx.volume_usd) || 0);
  if (usd < minUsd) return null;
  for (const [leg, other] of [[base, quote], [quote, base]]) {
    if (isQuote(chain, leg.address) || !isQuote(chain, other.address)) continue;
    const side = leg.type_swap === "to" ? "buy" : leg.type_swap === "from" ? "sell" : null;
    if (!side) continue;
    return {
      side,
      token: { address: leg.address, symbol: leg.symbol || String(leg.address).slice(0, 6) },
      usd,
      price: finite(leg.price) ?? finite(leg.nearest_price),
      qty: Math.abs(finite(leg.ui_change_amount) || 0) || Math.abs(finite(leg.ui_amount) || 0),
      ts: Number(tx.block_unix_time || 0),
      tx: tx.tx_hash || "",
    };
  }
  return null;
}

/** Price, market cap and liquidity plus name and logo for up to 20 tokens per call pair. Failures leave tokens bare. */
export async function tokenInfo(chain, addresses) {
  const unique = [...new Map(addresses.filter(Boolean).map((a) => [keyOf(a), a])).values()];
  const info = new Map();
  let failed = false;
  for (let i = 0; i < unique.length; i += 20) {
    const list = unique.slice(i, i + 20).join(",");
    const [market, meta] = await Promise.all([
      birdeye("/defi/v3/token/market-data/multiple", { list_address: list }, { chain }).catch(() => { failed = true; return {}; }),
      birdeye("/defi/v3/token/meta-data/multiple", { list_address: list }, { chain }).catch(() => { failed = true; return {}; }),
    ]);
    for (const [address, row] of Object.entries(market || {})) {
      info.set(keyOf(address), { ...(info.get(keyOf(address)) || {}), price: finite(row?.price), market_cap: finite(row?.market_cap), liquidity: finite(row?.liquidity) });
    }
    for (const [address, row] of Object.entries(meta || {})) {
      info.set(keyOf(address), { ...(info.get(keyOf(address)) || {}), symbol: row?.symbol || null, name: row?.name || null, logo: row?.logo_uri || null });
    }
  }
  return { info, failed };
}
