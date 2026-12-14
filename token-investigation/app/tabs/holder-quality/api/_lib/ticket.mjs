// Scan tickets. POST /api/scan (the Scan holders button) checks the visitor's limits once and hands back a
// ticket for one token and one depth; holder pages past the first FREE_DEPTH holders and every identity batch
// need it (header x-scan-ticket), so a link or a script cannot run those steps on its own.
// A ticket is "<address>.<depth>.<expiry>.<signature>", signed with HMAC-SHA256 by a server secret
// (SCAN_TICKET_SECRET, else derived from BIRDEYE_API_KEY); it carries no key material and expires after 20 minutes.
import { createHmac, timingSafeEqual } from "node:crypto";

export const TICKET_SECONDS = 20 * 60;

class TicketError extends Error {
  constructor(message) {
    super(message);
    this.name = "TicketError";
    this.status = 403;
  }
}

function secret() {
  return process.env.SCAN_TICKET_SECRET || `holder-quality-ticket:${process.env.BIRDEYE_API_KEY || ""}`;
}

const sign = (body) => createHmac("sha256", secret()).update(body).digest("base64url");

export function issue(address, depth, now = Date.now()) {
  const body = `${address}.${depth}.${Math.floor(now / 1000) + TICKET_SECONDS}`;
  return `${body}.${sign(body)}`;
}

/** The ticket's depth when it is valid for this token and covers `need` holders; otherwise a 403. */
export function check(ticket, address, need = 0, now = Date.now()) {
  const restart = "Start the scan with the Scan holders button on the page.";
  const parts = String(ticket || "").split(".");
  if (parts.length !== 4) throw new TicketError(`This step of a scan needs a scan ticket. ${restart}`);
  const [tokenAddress, depthText, expiryText, signature] = parts;
  const expected = Buffer.from(sign(`${tokenAddress}.${depthText}.${expiryText}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new TicketError(`The scan ticket is not valid. ${restart}`);
  if (Number(expiryText) * 1000 < now) throw new TicketError(`The scan ticket has expired. ${restart}`);
  if (address && tokenAddress !== address) throw new TicketError(`The scan ticket is for another token. ${restart}`);
  const depth = Number(depthText);
  if (need > depth) throw new TicketError(`The scan ticket covers the top ${depth} holders only. ${restart}`);
  return depth;
}
