// The holder scan, one step at a time. Same rules as the source tool:
//   token     name, symbol and logo from the token metadata
//   holders   one page of the holder list; owners with a positive balance
//   identity  a holder counts when Birdeye identifies it as a wallet with at least one owned domain
// The browser drives the pages and batches (app.js), so a 10,000-holder scan is
// never one long server call.
import { BirdeyeError, birdeye } from "./birdeye.mjs";

// The identity signal: Solana Name Service domains.
export const DOMAIN_SUFFIX = ".sol";
const IDENTITY_PLAN_NOTE = "Wallet Identity Multiple needs a Premium, Business or Enterprise Birdeye Data plan.";

export async function fetchMetadata(address) {
  const data = await birdeye("/defi/v3/token/meta-data/single", { params: { address } });
  if (!data) throw new BirdeyeError("Birdeye has no token at this Solana address.", 404);
  return {
    name: data.name || data.symbol || "Solana token",
    symbol: data.symbol || "TOKEN",
    logo: data.logo_uri || data.logoURI || data.logo || data.image || "",
  };
}

// `rows` counts every row Birdeye returned (it drives paging); `items` keeps
// owners with a positive balance only.
export async function fetchHolderPage(address, offset, limit) {
  const data = await birdeye("/defi/v3/token/holder", {
    params: { address, offset, limit, ui_amount_mode: "scaled" },
  });
  const rows = Array.isArray(data?.items) ? data.items : [];
  const items = [];
  for (const row of rows) {
    if (!row.owner || Number(row.ui_amount) <= 0) continue;
    items.push({ address: row.owner, balance: Number(row.ui_amount) || 0 });
  }
  return { items, rows: rows.length, end: rows.length < limit };
}

export async function resolveIdentityBatch(addresses) {
  const data = await birdeye("/identity/v1/multiple", {
    method: "POST",
    body: { addresses },
    planNote: IDENTITY_PLAN_NOTE,
  });
  const identities = [];
  for (const [address, identity] of Object.entries(data || {})) {
    if (identity?.type !== "wallet") continue;
    const domains = Array.isArray(identity.domains)
      ? identity.domains.filter((domain) => typeof domain === "string" && domain.endsWith(DOMAIN_SUFFIX))
      : [];
    const domainsTotal = Number(identity.domains_total) || domains.length;
    if (!domainsTotal && !domains.length) continue;
    const label = typeof identity.label === "string" && identity.label.endsWith(DOMAIN_SUFFIX) ? identity.label : null;
    identities.push({ address, domain: domains[0] || label || `Unnamed ${DOMAIN_SUFFIX} owner`, domainsTotal });
  }
  return { identities, checked: addresses.length };
}
