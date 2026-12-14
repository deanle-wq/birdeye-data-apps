// Token profile: overview, security flags and markets, from Birdeye.
// Same endpoints as the source (dashboard.html:719-726) plus /defi/token_security;
// /defi/price is read with ui_amount_mode=scaled for the Scaled UI multiplier.
import { birdeye } from "./birdeye.mjs";
import { RANGES } from "./inputs.mjs";

const num = (value) => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function pickOverview(ov = {}) {
  const ext = ov.extensions || {};
  return {
    name: ov.name || null,
    symbol: ov.symbol || null,
    logo: ov.logoURI || null,
    decimals: num(ov.decimals),
    price: num(ov.price),
    change_1h: num(ov.priceChange1hPercent),
    change_24h: num(ov.priceChange24hPercent),
    market_cap: num(ov.marketCap ?? ov.mc),
    fdv: num(ov.fdv),
    liquidity: num(ov.liquidity),
    supply: num(ov.totalSupply ?? ov.supply),
    circulating_supply: num(ov.circulatingSupply),
    holders: num(ov.holder),
    volume_24h: num(ov.v24hUSD),
    buys_24h: num(ov.buy24h),
    sells_24h: num(ov.sell24h),
    wallets_24h: num(ov.uniqueWallet24h),
    links: Object.fromEntries(["website", "twitter", "telegram", "discord"].filter((k) => typeof ext[k] === "string" && /^https?:\/\//.test(ext[k])).map((k) => [k, ext[k]])),
  };
}

const yes = (v) => v === true || v === 1 || v === "1";
const no = (v) => v === false || v === 0 || v === "0";
const pct = (fraction) => (num(fraction) === null ? null : `${(num(fraction) * 100).toFixed(2)}%`);

// One row per flag Birdeye returned. level: ok | warn | bad | info.
export function securityFlags(s, chainId) {
  if (!s || typeof s !== "object" || !Object.keys(s).length) return [];
  const rows = [];
  const add = (label, value, level) => {
    if (value !== null && value !== undefined) rows.push({ label, value: String(value), level });
  };
  const bool = (label, raw, badWhenYes = "warn") => {
    if (yes(raw)) add(label, "Yes", badWhenYes);
    else if (no(raw)) add(label, "No", "ok");
  };
  if (chainId === "solana") {
    bool("Mutable metadata", s.mutableMetadata);
    if (s.freezeAuthority) add("Freeze authority", s.freezeAuthority, "bad");
    else bool("Freezeable", s.freezeable, "bad");
    bool("Transfer fee", s.transferFeeEnable);
    bool("Non-transferable", s.nonTransferable, "bad");
    bool("Token-2022", s.isToken2022, "info");
    if (yes(s.jupStrictList)) add("Jupiter strict list", "Listed", "ok");
    else if (no(s.jupStrictList)) add("Jupiter strict list", "Not listed", "info");
    const top10 = num(s.top10HolderPercent);
    if (top10 !== null) add("Top 10 holders", pct(top10), top10 > 0.5 ? "warn" : "info");
    add("Creator holds", pct(s.creatorPercentage), "info");
    add("Creator", s.creatorAddress, "info");
  } else {
    bool("Honeypot", s.isHoneypot, "bad");
    bool("Cannot sell all", s.cannotSellAll, "bad");
    bool("Owner can change balances", s.ownerChangeBalance, "bad");
    bool("Hidden owner", s.hiddenOwner, "bad");
    if (no(s.isOpenSource)) add("Open source", "No", "warn");
    else if (yes(s.isOpenSource)) add("Open source", "Yes", "ok");
    bool("Proxy contract", s.isProxy);
    bool("Mintable", s.isMintable);
    bool("Transfers can be paused", s.transferPausable);
    bool("Blacklist", s.isBlacklisted);
    for (const [label, raw] of [["Buy tax", s.buyTax], ["Sell tax", s.sellTax]]) {
      const v = num(raw);
      if (v !== null) add(label, pct(v), v > 0 ? "warn" : "ok");
    }
    add("Creator holds", pct(s.creatorPercentage), "info");
    add("Owner", s.ownerAddress, "info");
  }
  return rows;
}

export function pickMarkets(data) {
  const items = Array.isArray(data?.items) ? data.items : [];
  return {
    total: num(data?.total) ?? items.length,
    items: items.map((m) => ({
      address: m.address || null,
      name: m.name || [m.base?.symbol, m.quote?.symbol].filter(Boolean).join("-") || null,
      source: m.source || m.dex || m.platform || null,
      liquidity: num(m.liquidity),
      volume_24h: num(m.volume24h ?? m.v24hUSD ?? m.volume24hUSD),
    })),
  };
}

function securityNote(result) {
  if (result.status === "fulfilled" || /not supported/i.test(result.reason?.message || "")) return "Birdeye has no security scan for this token yet.";
  return result.reason.message;
}

// Overview is required (it proves Birdeye knows the token); security and markets
// are optional and come back as null with a note when Birdeye has none.
export async function fetchProfile(address, chainId, { markets = 10 } = {}) {
  const common = { chain: chainId };
  const [ov, sec, mk, px] = await Promise.allSettled([
    birdeye("/defi/token_overview", { ...common, params: { address } }),
    birdeye("/defi/token_security", { ...common, params: { address } }),
    birdeye("/defi/v2/markets", { ...common, params: { address, sort_by: "liquidity", sort_type: "desc", offset: 0, limit: markets } }),
    // Scaled UI tokens (Solana Token-2022, e.g. PreStocks): overview prices are per UI token,
    // OHLCV is in raw units. The multiplier lets the chart use the same unit.
    chainId === "solana" ? birdeye("/defi/price", { ...common, params: { address, ui_amount_mode: "scaled" } }) : Promise.resolve(null),
  ]);
  if (ov.status === "rejected") throw ov.reason;
  const overview = pickOverview(ov.value || {});
  if (!overview.symbol && overview.price === null) {
    const error = new Error(`Birdeye has no market data for this address on ${chainId}. Check the address and the chain.`);
    error.status = 404;
    throw error;
  }
  const scaled = px.status === "fulfilled" && px.value?.isScaledUiToken === true && num(px.value.multiplier) > 0;
  const flags = sec.status === "fulfilled" ? securityFlags(sec.value, chainId) : [];
  return {
    address,
    chain: chainId,
    overview,
    scaled_ui: scaled,
    multiplier: scaled ? num(px.value.multiplier) : 1,
    security: flags.length ? flags : null,
    security_note: flags.length ? null : securityNote(sec),
    markets: mk.status === "fulfilled" ? pickMarkets(mk.value) : null,
    markets_note: mk.status === "rejected" ? mk.reason.message : null,
    as_of: new Date().toISOString(),
  };
}

export async function fetchChart(address, chainId, rangeId, now = Math.floor(Date.now() / 1000)) {
  const r = RANGES[rangeId];
  const data = await birdeye("/defi/ohlcv", { chain: chainId, params: { address, type: r.type, time_from: now - r.seconds, time_to: now } });
  const points = (data?.items || [])
    .map((item) => ({ t: num(item.unixTime), c: num(item.c) }))
    .filter((p) => p.t !== null && p.c !== null);
  return { address, chain: chainId, range: rangeId, candle: r.type, points };
}
