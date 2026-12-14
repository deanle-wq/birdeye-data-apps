import { allowance, guard } from "./_lib/guard.mjs";
// POST /api/identities  { "addresses": [up to 100 holder wallets] }   header x-scan-ticket: <ticket from POST /api/scan>
//   → the wallets Birdeye identifies with at least one owned .sol domain.
// Every batch needs the ticket of a scan started with the Scan holders button, and one visitor may resolve
// IDENTITY_BATCHES_PER_HOUR batches an hour (default 120: a 10,000-holder scan is 100).
import { fail, jsonBody, onlyPost, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import { resolveIdentityBatch } from "./_lib/scan.mjs";
import { check } from "./_lib/ticket.mjs";

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyPost(request, response)) return;
  try {
    const addresses = inputs.addresses(jsonBody(request).addresses);
    check(request.headers?.["x-scan-ticket"], null);
    const limit = inputs.identityBatchesPerHour();
    if (!(await allowance(request, response, {
      name: "identity",
      limit,
      message: `This connection has resolved ${limit} identity batches (${(limit * 100).toLocaleString("en-US")} holder wallets) in the last hour, the most one visitor may. Try again later, scan fewer holders, or open a preset's saved sample.`,
    }))) return;
    const result = await resolveIdentityBatch(addresses);
    return send(response, 200, result);
  } catch (error) {
    return fail(response, error);
  }
}
