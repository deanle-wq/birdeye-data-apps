// Server-side input validation. The browser twin is ../../inputs.js.

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[0-9a-fA-F]{40}$/;

export const MAX_CHECK = 250; // pump.fun lists at most 250 tokens per creator
export const MAX_MIN_LIQUIDITY = 10_000_000;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

export function wallet(value) {
  const address = String(value || "").trim();
  if (!address) throw new InputError("Enter a Solana dev wallet address.");
  if (EVM_RX.test(address)) throw new InputError("This tab covers Solana pump.fun creators: enter a Solana address.");
  if (!SOLANA_RX.test(address)) throw new InputError(`"${address.slice(0, 48)}" is not a Solana wallet address.`);
  return address;
}

/** How many listed tokens (largest pump.fun market cap first) get a live Birdeye market check. */
export function check(value) {
  if (value === undefined || value === null || value === "") return 40;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX_CHECK) throw new InputError(`Live check must be a whole number of tokens from 0 to ${MAX_CHECK}.`);
  return n;
}

/** Liquidity (USD) at or above which a checked token counts as still trading. */
export function minLiquidity(value) {
  if (value === undefined || value === null || value === "") return 1000;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > MAX_MIN_LIQUIDITY) throw new InputError(`Minimum liquidity must be from 0 to ${MAX_MIN_LIQUIDITY} USD.`);
  return n;
}

export function all(query) {
  return { wallet: wallet(query.wallet), check: check(query.check), minLiquidity: minLiquidity(query.min_liquidity) };
}
