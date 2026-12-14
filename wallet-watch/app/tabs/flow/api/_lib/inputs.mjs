// Server-side input validation. The browser twin is ../../inputs.js.

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[0-9a-fA-F]{40}$/;
const ENTITY_RX = /^[A-Za-z0-9][A-Za-z0-9 .&'-]{1,39}$/;

export const DIRECTIONS = ["out", "in", "both"];
export const MAX_HOURS = 2160; // 90 days
export const MAX_GAP_HOURS = 720;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

export function wallet(value) {
  const address = String(value || "").trim();
  if (!address) throw new InputError("Enter a Solana wallet address.");
  if (EVM_RX.test(address)) throw new InputError("This tab reads Solana wallets only: Birdeye's wallet transfer history covers Solana.");
  if (!SOLANA_RX.test(address)) throw new InputError(`"${address.slice(0, 48)}" is not a Solana wallet address.`);
  return address;
}

export function direction(value) {
  const d = String(value || "out").trim().toLowerCase();
  if (!DIRECTIONS.includes(d)) throw new InputError(`Direction must be one of: ${DIRECTIONS.join(", ")}.`);
  return d;
}

/** "" (every token), "SOL" (native SOL and wrapped SOL), or a token mint. */
export function token(value) {
  const t = String(value || "").trim();
  if (!t) return "";
  if (t.toUpperCase() === "SOL") return "SOL";
  if (!SOLANA_RX.test(t)) throw new InputError(`Token filter "${t.slice(0, 48)}" is not a Solana mint address (or SOL).`);
  return t;
}

/** "" (no clock), a Solana address, or a Birdeye entity / label name such as "Kraken". */
export function destination(value) {
  const t = String(value || "").trim();
  if (!t) return null;
  if (SOLANA_RX.test(t)) return { kind: "address", value: t };
  if (ENTITY_RX.test(t)) return { kind: "name", value: t };
  throw new InputError(`Destination "${t.slice(0, 48)}" must be a Solana address or a label name such as Kraken (2–40 letters, digits, spaces).`);
}

/** Optional Birdeye entity whose wallets count as the wallet's own (moves to them are kept apart), e.g. "Binance". */
export function exclude(value) {
  const t = String(value || "").trim();
  if (!t) return null;
  if (!ENTITY_RX.test(t)) throw new InputError(`Own entity "${t.slice(0, 48)}" must be a label name such as Binance (2–40 letters, digits, spaces).`);
  return t;
}

export function hours(value) {
  if (value === undefined || value === null || value === "") return 24;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_HOURS) throw new InputError(`Window must be a whole number of hours from 1 to ${MAX_HOURS} (90 days).`);
  return n;
}

export function gapHours(value) {
  if (value === undefined || value === null || value === "") return 24;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > MAX_GAP_HOURS) throw new InputError(`Batch gap must be from 1 to ${MAX_GAP_HOURS} hours.`);
  return n;
}

export function all(query) {
  const out = {
    wallet: wallet(query.wallet),
    direction: direction(query.direction),
    token: token(query.token),
    destination: destination(query.destination),
    hours: hours(query.hours),
    gapHours: gapHours(query.gap),
    exclude: exclude(query.exclude),
  };
  if (out.destination && out.direction === "in") throw new InputError("The clock times transfers out to a destination: use direction out or both with a destination.");
  if (out.destination?.kind === "address" && out.destination.value === out.wallet) throw new InputError("The destination is the wallet itself.");
  return out;
}
