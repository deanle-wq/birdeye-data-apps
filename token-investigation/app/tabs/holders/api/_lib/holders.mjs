// The data behind one bubble map, read live for any token. Same calls and
// parameters as the source tool's fetch script (fetch_kol_autopsy.py), holder part:
//   token_overview         symbol, name, logo, total supply, holder count
//   v3/token/market-data   total supply, only when the overview has none (the
//                          source used `overview.totalSupply || market.total_supply`)
//   v3/token/holder        top holders, 5 pages of 100 (offset 0..400), 0.12 s apart
// Sorting, shares and the bubble layout happen in the browser (../../bubble.js),
// as they did in the source page.
import { BirdeyeError, birdeye } from "./birdeye.mjs";

export const HOLDER_PAGES = 5;
export const HOLDER_PAGE_SIZE = 100;
export const PAGE_GAP_MS = 120;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};
// Errors that should stop the whole read instead of degrading one section.
const fatal = (error) => error.status === 503 || error.status === 429 || error.status === 504;

// Logos hosted on gmgn.ai (also when wrapped in another URL) are not shown.
function logo(url) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  return /gmgn\.ai/i.test(decodeURIComponent(url)) ? null : url;
}

async function optional(path, params, chain) {
  try {
    return { data: await birdeye(path, { params, chain }) };
  } catch (error) {
    if (fatal(error)) throw error;
    return { data: null, error };
  }
}

export async function fetchHolderMap(address, chain) {
  const overview = await optional("/defi/token_overview", { address }, chain);
  const ov = overview.data || {};

  let supply = positive(ov.totalSupply);
  let supplySource = supply ? "token_overview" : null;
  if (!supply) {
    const market = await optional("/defi/v3/token/market-data", { address }, chain);
    supply = positive(market.data?.total_supply);
    if (supply) supplySource = "market_data";
  }

  const holders = [];
  let pagesRead = 0;
  let warning = null;
  for (let page = 0; page < HOLDER_PAGES; page += 1) {
    if (page) await sleep(PAGE_GAP_MS);
    let data;
    try {
      data = await birdeye("/defi/v3/token/holder", {
        params: { address, limit: HOLDER_PAGE_SIZE, offset: page * HOLDER_PAGE_SIZE },
        chain,
      });
    } catch (error) {
      // The first page is the map; a later page failing keeps what was read.
      if (page === 0 || fatal(error)) throw error;
      warning = `Birdeye stopped answering after ${holders.length} holders (${error.message}).`;
      break;
    }
    pagesRead += 1;
    const rows = Array.isArray(data?.items) ? data.items : [];
    for (const row of rows) holders.push({ owner: row.owner || null, ui_amount: Number(row.ui_amount) || 0 });
    if (rows.length < HOLDER_PAGE_SIZE) break; // a short page is the end of the list
  }

  const known = Boolean(ov.symbol || ov.name || supply);
  if (!holders.length && !known) {
    throw new BirdeyeError(`Birdeye has no token at ${address.slice(0, 6)}…${address.slice(-4)} on ${chain}. Check that it is a token mint, not a wallet.`, 404);
  }

  return {
    address,
    chain,
    token: {
      symbol: ov.symbol || null,
      name: ov.name || null,
      logo: logo(ov.logoURI),
      supply,
      supply_source: supplySource,
      holder_count: positive(ov.holder),
    },
    holders,
    pages_read: pagesRead,
    max_holders: HOLDER_PAGES * HOLDER_PAGE_SIZE,
    warning,
    captured_at: new Date().toISOString(),
    source: "Birdeye Data",
  };
}
