// Route bodies as plain functions ({ status, body, cache }), so the api/*.mjs handlers stay short and the tests can call them.
//
// Who may start a Birdeye read (the key's spend):
// - GET serves a preset: a read a preset already covers (its cards or fewer, its days or fewer) is cut from the
//   preset's own read, shared and kept READ_TTL_MS. GET also serves any read made in the last READ_TTL_MS.
//   `refresh=1` on a GET changes nothing. Any other GET answers 409 `start_required` without calling Birdeye.
// - POST (the Load and Reload buttons) reads the inputs live. The handler checks the heavy limit first.
import { hasKey } from "./birdeye.mjs";
import { cached, peek } from "./cache.mjs";
import * as inputs from "./inputs.mjs";
import { presetFor } from "./presets.mjs";
import { loadCards } from "./pulse.mjs";
import * as rpc from "./providers/solana-rpc.mjs";

export const READ_TTL_MS = 60_000;
const FAILED_TTL_MS = 10_000; // a read with a failed card is kept briefly, so a retry comes soon
const SUPPLY_TTL_MS = 5_000;
const NO_STORE = "no-store, max-age=0";
const SHARED = "public, s-maxage=60, stale-while-revalidate=120";
const message = (error) => (Number(error?.status) && error.status !== 500 ? error.message : "Something went wrong on the server.");
const NO_KEY = "BIRDEYE_API_KEY is not set on the server: put it in app/.env for a local run, or in the Vercel project's Environment Variables. The heartbeat still runs; the Birdeye cards need the key.";

/** Hard caps a visitor cannot raise, shown on the page. */
export function limits() {
  return {
    days_max: inputs.MAX_DAYS,
    accounts_max: inputs.MAX_ACCOUNTS,
    mints_max: inputs.MAX_MINTS,
    supply_mints_max: inputs.MAX_SUPPLY_MINTS,
    live_reads_per_hour: Number(process.env.HEAVY_LIMIT_PER_HOUR) || 6,
  };
}

/** Most Birdeye calls one read of these inputs makes (shared reads counted once). */
export function callBudget(input) {
  const c = new Set(input.cards);
  let n = 0;
  if (c.has("market")) n += Math.ceil(input.days / 10) + 1;
  if (input.signature) n += 1; // transaction detail
  if (c.has("account")) n += 1;
  if (c.has("account-batch")) n += 1;
  if (c.has("inventory") || c.has("metadata-batch")) n += 2; // token accounts + metadata batch
  if (c.has("token")) n += 1;
  return n;
}

const keyOf = (input) => JSON.stringify(["pulse", input.chain, input.cards, input.signature, input.account, input.token, input.owner, input.days]);
const ttlOf = (body) => (Object.values(body.cards).every((card) => card.ok) ? READ_TTL_MS : FAILED_TTL_MS);

async function read(input) {
  const cards = await loadCards(input);
  return { chain: input.chain, inputs: input, cards, captured_at: new Date().toISOString(), source: `Birdeye Data · x-chain: ${input.chain}` };
}

/** The part of a preset's read this request asks for: its cards, and the last `days` market buckets. */
function cut(body, input, presetId) {
  const cards = {};
  for (const id of input.cards) {
    const card = body.cards[id];
    cards[id] = id === "market" && card?.ok && card.data.items.length > input.days
      ? { ...card, data: { ...card.data, items: card.data.items.slice(-input.days), days: input.days } }
      : card;
  }
  return { ...body, inputs: input, cards, preset: presetId };
}

/** Input and key check for a POST, before the heavy limit is counted. null when the read may start. */
export function checkPulse(query = {}) {
  try {
    inputs.pulse(query);
    if (!hasKey()) return { status: 503, body: { error: NO_KEY }, cache: NO_STORE };
    return null;
  } catch (error) {
    return { status: Number(error?.status) || 500, body: { error: message(error) }, cache: NO_STORE };
  }
}

/** GET|POST /api/pulse?cards=…&chain=solana&signature=…&account=…&token=…&owner=…&days=30 (start = POST) */
export async function pulseRoute(query = {}, { start = false } = {}) {
  try {
    const input = inputs.pulse(query);
    if (!hasKey()) return { status: 503, body: { error: NO_KEY }, cache: NO_STORE };
    const key = keyOf(input);
    if (start) {
      const body = await cached(key, ttlOf, () => read(input), { fresh: true });
      return { status: 200, body: { ...body, limits: limits() }, cache: NO_STORE };
    }
    const preset = presetFor(input);
    if (preset) {
      const body = await cached(keyOf(preset.input), ttlOf, () => read(preset.input));
      return { status: 200, body: { ...cut(body, input, preset.id), limits: limits() }, cache: SHARED };
    }
    const recent = peek(key);
    if (recent) return { status: 200, body: { ...(await recent), limits: limits() }, cache: SHARED };
    const lim = limits();
    const calls = callBudget(input);
    return {
      status: 409,
      body: {
        error: `These inputs are not a preset, so opening the link does not read them: one live read makes up to ${calls} Birdeye call${calls === 1 ? "" : "s"}. Press Load to read them (${lim.live_reads_per_hour} live reads an hour per visitor; the presets load freely).`,
        start_required: true,
        calls,
        limits: lim,
      },
      cache: NO_STORE,
    };
  } catch (error) {
    return { status: Number(error?.status) || 500, body: { error: message(error) }, cache: NO_STORE };
  }
}

/** GET /api/heartbeat?chain=solana[&exclude=<signature>] (Solana RPC, no Birdeye key needed) */
export async function heartbeatRoute(query = {}) {
  try {
    inputs.servedChain(inputs.chain(query.chain));
    const exclude = query.exclude && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(query.exclude) ? query.exclude : null;
    return { status: 200, body: { data: await rpc.heartbeat(exclude) }, cache: NO_STORE };
  } catch (error) {
    return { status: error?.status === 400 ? 400 : 503, body: { error: error?.status === 400 ? error.message : error?.message || "Heartbeat source failed" }, cache: NO_STORE };
  }
}

/** GET /api/mint-supply?mints=<mint>,…[&chain=solana] (Solana RPC getTokenSupply, kept 5 s per mint list) */
export async function supplyRoute(query = {}) {
  try {
    inputs.servedChain(inputs.chain(query.chain));
    const mints = inputs.mints(query.mints);
    if (!mints.length) throw new inputs.InputError("Enter at least one mint for the supply feed.");
    const data = await cached(`supply:${mints.join(",")}`, SUPPLY_TTL_MS, () => rpc.supplies(mints));
    return { status: 200, body: { data }, cache: NO_STORE };
  } catch (error) {
    return { status: error?.status === 400 ? 400 : 503, body: { error: error?.message || "Mint supply source failed" }, cache: NO_STORE };
  }
}

/** Sends a route body through a Vercel-style response. */
export function reply(response, { status, body, cache }) {
  response.setHeader("Cache-Control", cache);
  return response.status(status).json(body);
}

/** Only the listed methods; otherwise 405. */
export function allow(request, response, methods) {
  if (request.method && !methods.includes(request.method)) {
    response.setHeader("Allow", methods.join(", "));
    reply(response, { status: 405, body: { error: "Method not allowed" }, cache: NO_STORE });
    return false;
  }
  return true;
}
