// Portfolio engine, kept from the source tool's live wallet drawer (api/live.mjs).
// Solana holdings come from Birdeye. Birdeye's wallet holdings cover Solana only, so 0x wallets show none.
import { birdeye } from "./birdeye.mjs";

// Pagination of /wallet/v2/current-net-worth, unchanged from the source.
export const SOL_PAGE_SIZE = 100;
export const SOL_MAX_HOLDINGS = 10_000;
// A plain read (a page load, a link, Refresh) stops at this many holdings (10 pages); reading on to
// SOL_MAX_HOLDINGS (up to 100 pages) is the drawer's Read all holdings button, a large job.
export const SOL_LINK_HOLDINGS = 1_000;
const SOL_PAGE_BATCH = 5;
const META_BATCH = 50;

export function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function solPage(address, offset) {
  return birdeye(
    "/wallet/v2/current-net-worth",
    { wallet: address, sort_type: "desc", sort_by: "value", offset, limit: SOL_PAGE_SIZE },
    { chain: "solana" },
  );
}

/** Every page of a Solana wallet's holdings, five pages at a time, up to `max` (at most Birdeye's 10,000 offset boundary). */
async function allSolHoldings(address, max = SOL_MAX_HOLDINGS) {
  const first = await solPage(address, 0);
  const pages = [first];
  let complete = (first.items || []).length < SOL_PAGE_SIZE;
  for (let offset = SOL_PAGE_SIZE; !complete && offset < max; offset += SOL_PAGE_SIZE * SOL_PAGE_BATCH) {
    const offsets = Array.from(
      { length: Math.min(SOL_PAGE_BATCH, Math.ceil((max - offset) / SOL_PAGE_SIZE)) },
      (_, index) => offset + index * SOL_PAGE_SIZE,
    );
    const batch = await Promise.all(offsets.map((pageOffset) => solPage(address, pageOffset)));
    for (const page of batch) {
      pages.push(page);
      if ((page.items || []).length < SOL_PAGE_SIZE) {
        complete = true;
        break;
      }
    }
  }
  const seen = new Set();
  const rows = pages.flatMap((page) => page.items || []).filter((row) => {
    const key = String(row.address || "").toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { first, rows, complete };
}

/** Token metadata for rows Birdeye returned without a symbol, name or logo. */
async function tokenMetadataMap(chain, addresses) {
  const unique = [...new Set(addresses.filter(Boolean).map(String))];
  const result = new Map();
  for (let offset = 0; offset < unique.length; offset += META_BATCH) {
    const data = await birdeye(
      "/defi/v3/token/meta-data/multiple",
      { list_address: unique.slice(offset, offset + META_BATCH).join(",") },
      { chain },
    );
    for (const [address, row] of Object.entries(data || {})) result.set(address.toLowerCase(), row || {});
  }
  return result;
}

export async function solanaPortfolio(address, { maxHoldings = SOL_LINK_HOLDINGS } = {}) {
  const max = Math.min(Math.max(SOL_PAGE_SIZE, maxHoldings), SOL_MAX_HOLDINGS);
  const { first, rows, complete } = await allSolHoldings(address, max);
  let metadata = new Map();
  try {
    metadata = await tokenMetadataMap(
      "solana",
      rows
        .filter((item) => !item.symbol || String(item.symbol).toLowerCase() === "unknown" || !item.name || !item.logo_uri)
        .map((item) => item.address),
    );
  } catch {
    metadata = new Map(); // holdings still render with the fields Birdeye returned
  }
  return {
    chain: "solana",
    status: "ready",
    source: "Birdeye Data current net worth",
    as_of: first.current_timestamp || new Date().toISOString(),
    total_value_usd: finite(first.total_value),
    complete,
    coverage: `${rows.length} current holdings · ${complete ? "fully paginated" : `capped at ${max.toLocaleString("en-US")}`}`,
    capped_at: complete ? null : max,
    more_available: !complete && max < SOL_MAX_HOLDINGS,
    items: rows.map((item) => {
      const meta = metadata.get(String(item.address || "").toLowerCase()) || {};
      return {
        address: item.address || "",
        symbol: item.symbol || meta.symbol || "",
        name: item.name || meta.name || "",
        logo: item.logo_uri || item.logoURI || item.logo_url || meta.logo_uri || meta.logoURI || "",
        balance: finite(item.amount),
        price_usd: finite(item.price),
        value_usd: finite(item.value),
      };
    }),
  };
}
