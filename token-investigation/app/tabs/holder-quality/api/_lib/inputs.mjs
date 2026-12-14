// Server-side input validation. The browser twin is ../../inputs.js.

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Birdeye's holder list can be paged to offset + limit <= 10,000.
export const HOLDER_WINDOW = 10_000;
export const HOLDER_PAGE_SIZE = 100;
export const IDENTITY_BATCH_SIZE = 100;
export const DEPTHS = [100, 200, 500, 1000, 5000, 10000];
// What a link (?address=) scans on page load: the top DEFAULT_DEPTH holders.
export const DEFAULT_DEPTH = 200;
// Holder pages up to FREE_DEPTH need no scan ticket; a deeper scan is a large job (heavy limit, per visitor an hour).
export const FREE_DEPTH = 500;

// Identity batches (100 wallets each) one visitor may resolve an hour. A 10,000-holder scan needs 100.
export function identityBatchesPerHour() {
  const configured = Number(process.env.IDENTITY_BATCHES_PER_HOUR);
  return Number.isInteger(configured) && configured > 0 ? configured : 120;
}

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

export function isSolanaAddress(value) {
  return typeof value === "string" && SOLANA_RX.test(value.trim());
}

// Deepest scan this deployment allows. MAX_SCAN_DEPTH lets a public deployment
// cap what one visitor can spend on the server's key.
export function maxDepth() {
  const configured = Number(process.env.MAX_SCAN_DEPTH);
  return Number.isInteger(configured) && configured >= HOLDER_PAGE_SIZE ? Math.min(configured, HOLDER_WINDOW) : HOLDER_WINDOW;
}

export function address(value) {
  const text = String(value || "").trim();
  if (!text) throw new InputError("Enter a Solana token address.");
  if (!isSolanaAddress(text)) throw new InputError("Enter a valid Solana token address (base58, 32 to 44 characters).");
  return text;
}

function integer(value, name, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new InputError(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

// One page of the holder list: offset + limit stay inside the scan window.
export function page(query) {
  const offset = integer(query.offset ?? 0, "offset", 0, HOLDER_WINDOW - 1);
  const limit = integer(query.limit ?? HOLDER_PAGE_SIZE, "limit", 1, HOLDER_PAGE_SIZE);
  const ceiling = maxDepth();
  if (offset + limit > ceiling) throw new InputError(`This deployment scans at most ${ceiling.toLocaleString("en-US")} holders.`);
  return { offset, limit };
}

// The depth of a scan to start: one of DEPTHS, at most the deployment cap.
export function depth(value) {
  const number = Number(value ?? DEFAULT_DEPTH);
  if (!DEPTHS.includes(number)) throw new InputError(`Depth must be one of ${DEPTHS.join(", ")}.`);
  const ceiling = maxDepth();
  if (number > ceiling) throw new InputError(`This deployment scans at most ${ceiling.toLocaleString("en-US")} holders.`);
  return number;
}

// A batch of holder wallets for the identity lookup (Birdeye takes up to 100).
export function addresses(value) {
  if (!Array.isArray(value) || !value.length) throw new InputError("Send a non-empty list of wallet addresses.");
  if (value.length > IDENTITY_BATCH_SIZE) throw new InputError(`Send at most ${IDENTITY_BATCH_SIZE} wallet addresses per batch.`);
  const list = [...new Set(value.map((item) => String(item || "").trim()))];
  const bad = list.find((item) => !isSolanaAddress(item));
  if (bad !== undefined) throw new InputError(`"${bad.slice(0, 50)}" is not a Solana wallet address.`);
  return list;
}
