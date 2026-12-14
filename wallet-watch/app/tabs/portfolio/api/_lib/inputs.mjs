// Server-side input validation. The browser twin is ../../inputs.js (which also parses wallet lists).

const SOLANA_RX = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RX = /^0x[0-9a-fA-F]{40}$/;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = "InputError";
    this.status = 400;
  }
}

/** One wallet address: a Solana address, or an 0x address (accepted, shown as "Solana wallets only"). */
export function wallet(value) {
  const address = String(value || "").trim();
  if (!address) throw new InputError("Enter a wallet address: a Solana address, or an 0x address for EVM chains.");
  if (SOLANA_RX.test(address)) return { address, kind: "solana" };
  if (EVM_RX.test(address)) return { address, kind: "evm" };
  throw new InputError(`"${address.slice(0, 48)}" is not a Solana or 0x wallet address.`);
}
