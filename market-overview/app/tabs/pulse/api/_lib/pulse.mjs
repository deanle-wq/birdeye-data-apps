// The live fetch behind each card: the same calls as the source's scripts/fetch_snapshot.py, one card at a time.
// A context memoises the shared reads (transaction, token accounts, metadata batch) so one request pays for each once.
import { birdeye } from "./birdeye.mjs";
import { MAX_ACCOUNTS, MAX_MINTS } from "./inputs.mjs";

export const DOCS = {
  market_metrics: { method: "GET", path: "/market/v1/blockchain-metrics", url: "https://docs.birdeye.so/reference/get-market-v1-blockchain-metrics", cu: 50 },
  account_detail: { method: "GET", path: "/blockchain/v1/account/detail", url: "https://docs.birdeye.so/reference/get-blockchain-v1-account-detail", cu: 5 },
  account_detail_multiple: { method: "POST", path: "/blockchain/v1/account/detail/multiple", url: "https://docs.birdeye.so/reference/post-blockchain-v1-account-detail-multiple", cu: null },
  token_accounts: { method: "GET", path: "/blockchain/v1/account/token-accounts", url: "https://docs.birdeye.so/reference/get-blockchain-v1-account-token-accounts", cu: 2 },
  token_metadata: { method: "GET", path: "/blockchain/v1/token/metadata", url: "https://docs.birdeye.so/reference/get-blockchain-v1-token-metadata", cu: 5 },
  token_metadata_multiple: { method: "POST", path: "/blockchain/v1/token/metadata/multiple", url: "https://docs.birdeye.so/reference/post-blockchain-v1-token-metadata-multiple", cu: null },
  transaction_detail: { method: "GET", path: "/blockchain/v1/transaction/detail", url: "https://docs.birdeye.so/reference/get-blockchain-v1-transaction-detail", cu: 10 },
};

/** Source sanitize_account(): drop raw `data`, cap parsed arrays at 16 items. */
export function sanitizeAccount(account) {
  if (!account || typeof account !== "object") return account ?? null;
  const { data: _raw, ...clean } = account;
  if (clean.data_parsed && typeof clean.data_parsed === "object" && !Array.isArray(clean.data_parsed)) {
    clean.data_parsed = Object.fromEntries(Object.entries(clean.data_parsed).map(([k, v]) => [k, Array.isArray(v) && v.length > 16 ? v.slice(0, 16) : v]));
  }
  return clean;
}

/** Source collect_address_fields(): every address-like field in the transaction, in order. */
export function collectAddresses(value, out = []) {
  if (Array.isArray(value)) value.forEach((item) => collectAddresses(item, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (["address", "owner", "post_owner", "pre_owner", "program_id"].includes(key) && typeof item === "string" && item.length >= 32 && item.length <= 48 && !out.includes(item)) out.push(item);
      collectAddresses(item, out);
    }
  }
  return out;
}

/** Source fetch_market_history(): 1D buckets backward, 10 per call, until `days` buckets. */
export async function marketHistory(chain, days) {
  const byTime = new Map();
  let cursor = null;
  for (let page = 0; page < Math.ceil(days / 10) + 1 && byTime.size < days; page += 1) {
    const params = { time_frame: "1D", direction: "backward", count: 10 };
    if (cursor !== null) params.time = cursor;
    const data = await birdeye("/market/v1/blockchain-metrics", { chain, params });
    const items = (data?.items || []).filter((item) => Number.isInteger(item?.unix_time));
    if (!items.length) break;
    items.forEach((item) => byTime.set(item.unix_time, item));
    const next = Math.min(...items.map((item) => item.unix_time)) - 1;
    if (next === cursor || data?.has_more === false) break;
    cursor = next;
  }
  return [...byTime.keys()].sort((a, b) => a - b).slice(-days).map((t) => byTime.get(t));
}

export function createContext(input) {
  const memo = new Map();
  const once = (key, fn) => {
    if (!memo.has(key)) memo.set(key, fn());
    return memo.get(key);
  };
  const call = (path, options = {}) => birdeye(path, { chain: input.chain, ...options });

  const tx = () => once("tx", async () => {
    const t = await call("/blockchain/v1/transaction/detail", { params: { signature: input.signature } });
    if (!t) throw Object.assign(new Error("Birdeye has no transaction with this signature."), { status: 404 });
    const logs = Array.isArray(t.log_messages) ? t.log_messages : [];
    return { ...t, log_messages_total: logs.length, log_messages: logs.slice(0, 80) };
  });
  // source: owner = signers[0] of the transaction, else the featured account
  const owner = () => once("owner", async () => input.owner || (input.signature ? (await tx()).signers?.[0] : null) || input.account);
  const tokenAccounts = () => once("token-accounts", async () => {
    const o = await owner();
    if (!o) throw Object.assign(new Error("Enter an owner (or a transaction signature) for the token-account card."), { status: 400 });
    return (await call("/blockchain/v1/account/token-accounts", { params: { owner: o, hide_zero: "false" } })) || [];
  });
  // source: mints from the transaction's token balance changes, then the owner's token accounts, featured token first
  const batchMints = () => once("mints", async () => {
    const mints = [];
    if (input.signature) for (const c of (await tx()).token_balance_changes || []) if (typeof c.mint === "string" && !mints.includes(c.mint)) mints.push(c.mint);
    for (const a of await tokenAccounts().catch(() => [])) if (typeof a.mint === "string" && !mints.includes(a.mint)) mints.push(a.mint);
    if (input.token && !mints.includes(input.token)) mints.unshift(input.token);
    return mints.slice(0, MAX_MINTS);
  });
  const metadataBatch = () => once("metadata", async () => {
    const mints = await batchMints();
    if (!mints.length) return {};
    return (await call("/blockchain/v1/token/metadata/multiple", { method: "POST", body: { tokens: mints } })) || {};
  });

  return {
    tx,
    owner,
    async market() {
      const items = await marketHistory(input.chain, input.days);
      if (items.length < 2) throw Object.assign(new Error("Birdeye returned fewer than two daily buckets."), { status: 404 });
      return { items, days: input.days, doc: DOCS.market_metrics };
    },
    async transaction() {
      return { signature: input.signature, transaction: await tx(), doc: DOCS.transaction_detail };
    },
    async account() {
      const detail = await call("/blockchain/v1/account/detail", { params: { address: input.account } });
      if (!detail) throw Object.assign(new Error("Birdeye returned no account at this address."), { status: 404 });
      return { address: input.account, detail: sanitizeAccount(detail), doc: DOCS.account_detail };
    },
    async "account-batch"() {
      const t = await tx();
      const o = await owner();
      const addresses = collectAddresses(t, input.account ? [input.account] : []);
      if (o && !addresses.includes(o)) addresses.unshift(o);
      const list = addresses.slice(0, MAX_ACCOUNTS);
      const batch = (await call("/blockchain/v1/account/detail/multiple", { method: "POST", body: { addresses: list } })) || {};
      return {
        signature: input.signature,
        addresses: list,
        batch: Object.fromEntries(list.map((a) => [a, batch[a] ? sanitizeAccount(batch[a]) : null])),
        doc: DOCS.account_detail_multiple,
      };
    },
    async inventory() {
      const accounts = await tokenAccounts();
      const metadata = await metadataBatch().catch(() => ({}));
      return { owner: await owner(), accounts, metadata, doc: DOCS.token_accounts };
    },
    async token() {
      const metadata = await call("/blockchain/v1/token/metadata", { params: { token: input.token } });
      if (!metadata) throw Object.assign(new Error("Birdeye returned no metadata for this mint."), { status: 404 });
      return { address: input.token, metadata, doc: DOCS.token_metadata };
    },
    async "metadata-batch"() {
      const mints = await batchMints();
      const batch = await metadataBatch();
      return { mints, batch: Object.fromEntries(mints.map((m) => [m, batch[m] ?? null])), doc: DOCS.token_metadata_multiple };
    },
  };
}

/** Runs the requested cards; one card's failure is reported on that card only. */
export async function loadCards(input) {
  const ctx = createContext(input);
  const entries = await Promise.all(input.cards.map(async (id) => {
    try {
      return [id, { ok: true, data: await ctx[id]() }];
    } catch (error) {
      return [id, { ok: false, status: Number(error?.status) || 500, error: Number(error?.status) ? error.message : "Something went wrong on the server." }];
    }
  }));
  return Object.fromEntries(entries);
}
