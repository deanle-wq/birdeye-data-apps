// Server-side input validation. The browser twin is ../../inputs.js.

// Hyperliquid market symbols as Birdeye lists them: "BTC", "kPEPE", "xyz:TSLA", "io:ANTH", "para:10Y".
// Case matters ("kPEPE"), so the symbol is passed through unchanged.
const MARKET_RX = /^(?:[a-z]{1,8}:)?[A-Za-z0-9]{1,20}$/;
const WALLET_RX = /^0x[a-fA-F0-9]{40}$/;
const TIMEFRAMES = new Set(["1d", "7d", "30d", "all"]);

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

export function market(value) {
  const symbol = String(value || "").trim();
  if (!symbol) throw new InputError("Pick a market, for example BTC or xyz:TSLA.");
  if (!MARKET_RX.test(symbol)) throw new InputError(`"${symbol.slice(0, 40)}" is not a Hyperliquid market symbol.`);
  return symbol;
}

export function wallet(value) {
  const address = String(value || "").trim();
  if (!WALLET_RX.test(address)) throw new InputError("Enter a valid 42-character EVM wallet address.");
  return address;
}

export function timeframe(value) {
  const frame = String(value || "1d");
  if (!TIMEFRAMES.has(frame)) throw new InputError("Timeframe must be 1d, 7d, 30d or all.");
  return frame;
}
