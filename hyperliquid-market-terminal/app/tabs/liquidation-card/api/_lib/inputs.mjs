// Server-side input validation. The browser twin is ../../inputs.js.

// Hyperliquid market symbols as Birdeye lists them: "BTC", "kPEPE", "xyz:TSLA", "io:ANTH".
// Case matters ("kPEPE"), so the symbol is passed through unchanged.
const MARKET_RX = /^(?:[a-z]{1,8}:)?[A-Za-z0-9]{1,20}$/;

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
