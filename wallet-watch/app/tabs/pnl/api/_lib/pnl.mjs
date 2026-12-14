// PnL engine, kept from the source tool's fetch_snapshot.py (fetch_wallet_pnl_details, lines 279-330):
// same request body, same per-chain method, same row filter and the same sort (total PnL, largest first).
import { birdeye } from "./birdeye.mjs";

export const PAGE_SIZE = 100;
const META_BATCH = 50;

export function finite(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Solana: weighted average cost over positions opened in the period. EVM: net cash flow over cumulative positions. */
export function methodFor(chain) {
  return chain === "solana"
    ? { position_scope: "duration_only", pnl_method: "wac" }
    : { position_scope: "cumulative", pnl_method: "net_cash" };
}

function mapRow(row, chain) {
  const pnl = row.pnl || {};
  const quantity = row.quantity || {};
  const cashflow = row.cashflow_usd || {};
  const pricing = row.pricing || {};
  const realized = finite(pnl.realized_profit_usd);
  const unrealized = finite(pnl.unrealized_usd);
  const total = finite(pnl.total_usd);
  if (total === null || realized === null || unrealized === null) return null; // as in the source
  return {
    chain,
    address: String(row.address || ""),
    symbol: row.symbol || "Unknown",
    name: "",
    logo: "",
    balance: finite(quantity.holding),
    price_usd: finite(pricing.current_price),
    value_usd: finite(cashflow.current_value),
    invested_usd: finite(cashflow.total_invested),
    sold_usd: finite(cashflow.total_sold),
    realized_pnl_usd: realized,
    unrealized_pnl_usd: unrealized,
    total_pnl_usd: total,
    total_pnl_percent: finite(pnl.total_percent),
    avg_buy_cost_usd: finite(pricing.avg_buy_cost),
    trade_count: finite((row.counts || {}).total_trade),
    last_trade_at: finite(row.last_trade_unix_time),
  };
}

function mapSummary(summary) {
  if (!summary || typeof summary !== "object") return null;
  const counts = summary.counts || {};
  const cashflow = summary.cashflow_usd || {};
  const pnl = summary.pnl || {};
  return {
    unique_tokens: finite(summary.unique_tokens),
    total_buy: finite(counts.total_buy),
    total_sell: finite(counts.total_sell),
    total_trade: finite(counts.total_trade),
    total_win: finite(counts.total_win),
    total_loss: finite(counts.total_loss),
    win_rate: finite(counts.win_rate),
    invested_usd: finite(cashflow.total_invested),
    sold_usd: finite(cashflow.total_sold),
    current_value_usd: finite(cashflow.current_value),
    realized_pnl_usd: finite(pnl.realized_profit_usd),
    realized_pnl_percent: finite(pnl.realized_profit_percent),
    unrealized_pnl_usd: finite(pnl.unrealized_usd),
    total_pnl_usd: finite(pnl.total_usd),
    avg_profit_per_trade_usd: finite(pnl.avg_profit_per_trade_usd),
  };
}

/** Names and logos for the listed tokens. Display only; a failure leaves the symbol from the PnL row. */
async function addMetadata(chain, tokens) {
  const addresses = [...new Set(tokens.map((t) => t.address).filter(Boolean))];
  const meta = new Map();
  try {
    for (let i = 0; i < addresses.length; i += META_BATCH) {
      const data = await birdeye(
        "/defi/v3/token/meta-data/multiple",
        { list_address: addresses.slice(i, i + META_BATCH).join(",") },
        { chain },
      );
      for (const [address, row] of Object.entries(data || {})) meta.set(address.toLowerCase(), row || {});
    }
  } catch {
    return false;
  }
  for (const token of tokens) {
    const row = meta.get(token.address.toLowerCase());
    if (!row) continue;
    token.name = row.name || "";
    token.logo = row.logo_uri || row.logoURI || "";
    if (!token.symbol || token.symbol === "Unknown") token.symbol = row.symbol || token.symbol;
  }
  return true;
}

export async function walletPnl(chain, wallet, { duration = "all", offset = 0 } = {}) {
  const method = methodFor(chain);
  const data = await birdeye("/wallet/v2/pnl/details", {}, {
    chain,
    method: "POST",
    body: { wallet, duration, ...method, sort_type: "desc", limit: PAGE_SIZE, offset },
  });
  const raw = Array.isArray(data?.tokens) ? data.tokens : [];
  const tokens = raw.map((row) => mapRow(row, chain)).filter(Boolean)
    .sort((left, right) => right.total_pnl_usd - left.total_pnl_usd);
  const metadata = tokens.length ? await addMetadata(chain, tokens) : true;
  return {
    chain,
    wallet,
    duration,
    method,
    offset,
    page_size: PAGE_SIZE,
    returned: raw.length,
    has_more: raw.length >= PAGE_SIZE,
    as_of: data?.meta?.time || new Date().toISOString(),
    summary: mapSummary(data?.summary),
    metadata: metadata ? "ready" : "unavailable",
    tokens,
  };
}
