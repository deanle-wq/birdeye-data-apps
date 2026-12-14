// Membership check for the Argus launchpad on Arc: asks the Argus portal contract, through Arc's
// public RPC, which of the candidate token addresses it launched (one Multicall3 call per 400).
// Ported unchanged from an earlier Birdeye Data tool (portal check).
// Candidates come from Birdeye's token list on Arc; Birdeye prices every kept token.
// Returns null when the RPC does not answer; the route then says this preset needs it.

const ARC_RPC_URL = process.env.ARC_RPC_URL || "https://rpc.mainnet.arc.io";
/** The host asked, named in the message when it does not answer. */
export const SOURCE = (() => { try { return `Arc's RPC (${new URL(ARC_RPC_URL).host})`; } catch { return "Arc's RPC"; } })();
const ARGUS_PORTAL = "0xB021Be536808f551b31789422Fd28a6c9c6e97Da";
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const BATCH = 400;

const abiWord = (value) => BigInt(value).toString(16).padStart(64, "0");
const cleanHex = (value) => String(value || "").replace(/^0x/, "").toLowerCase();

async function rpcCall(method, params) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(ARC_RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (payload.error) throw new Error(payload.error.message || "rpc error");
      return payload.result;
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return null;
}

// Multicall3 aggregate3((portal, allowFailure=true, isToken(address)) …): selector 0x82ad56cb; portal call 0x1f2d8550
export function encodePortalMulticall(addresses) {
  const tuples = addresses.map((address) => {
    const call = `1f2d8550${"0".repeat(24)}${cleanHex(address)}`;
    const paddedCall = call.padEnd(Math.ceil(call.length / 64) * 64, "0");
    return `${"0".repeat(24)}${cleanHex(ARGUS_PORTAL)}${abiWord(1)}${abiWord(96)}${abiWord(call.length / 2)}${paddedCall}`;
  });
  let cursor = addresses.length * 32;
  const offsets = tuples.map((tuple) => {
    const current = cursor;
    cursor += tuple.length / 2;
    return abiWord(current);
  }).join("");
  return `0x82ad56cb${abiWord(32)}${abiWord(addresses.length)}${offsets}${tuples.join("")}`;
}

function readAbiWord(payload, byteOffset) {
  const word = payload.slice(byteOffset * 2, byteOffset * 2 + 64);
  if (word.length !== 64) throw new Error("Arc portal multicall returned an invalid word");
  return BigInt(`0x${word}`);
}

export function decodePortalMulticall(result, addresses) {
  const payload = cleanHex(result);
  if (payload.length < 128) throw new Error("Arc portal multicall returned an invalid payload");
  const topOffset = Number(readAbiWord(payload, 0));
  const count = Number(readAbiWord(payload, topOffset));
  if (count !== addresses.length) throw new Error("Arc portal multicall returned a mismatched result count");
  const offsetsBase = topOffset + 32;
  const verified = new Set();
  addresses.forEach((address, index) => {
    const tupleStart = offsetsBase + Number(readAbiWord(payload, offsetsBase + index * 32));
    const success = readAbiWord(payload, tupleStart) !== 0n;
    const bytesStart = tupleStart + Number(readAbiWord(payload, tupleStart + 32));
    const bytesLength = Number(readAbiWord(payload, bytesStart));
    const valueStart = (bytesStart + 32) * 2;
    const value = payload.slice(valueStart, valueStart + bytesLength * 2);
    if (success && value.length >= 64 && BigInt(`0x${value.slice(0, 64)}`) !== 0n) verified.add(address.toLowerCase());
  });
  return verified;
}

/** The subset of `addresses` the Argus portal launched (lower-case), or null when Arc's RPC does not answer. */
export async function verify(addresses) {
  try {
    const verified = new Set();
    for (let i = 0; i < addresses.length; i += BATCH) {
      const batch = addresses.slice(i, i + BATCH);
      const result = await rpcCall("eth_call", [{ to: MULTICALL3, data: encodePortalMulticall(batch) }, "latest"]);
      decodePortalMulticall(result, batch).forEach((a) => verified.add(a));
    }
    return verified;
  } catch {
    return null;
  }
}
