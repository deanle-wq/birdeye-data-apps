import { guard } from "./_lib/guard.mjs";
// GET  /api/timeline?chain=<chain>[&token=<address>]
// → how many stock tokens were deployed on the chain per day (and in total), with the input token's own
//   deploy date. Robinhood Chain only: membership comes from Robinhood's asset registry. Other chains,
//   or a registry that does not answer, return { available: false, reason } and the page hides the section.
//   A GET dates tokens from the saved list and this instance's memory only, plus the input token itself
//   (at most LOOKUPS_PER_GET Birdeye call); `pending` says how many registry tokens are still undated.
// POST /api/timeline?chain=<chain>[&token=<address>]  (the page's "Date … more" button)
// → the same answer after looking up at most LOOKUPS_PER_JOB missing deploy dates. It is a job: it counts
//   against the per-visitor hourly limit (guard heavy), and one job runs at a time per instance.
import { birdeye } from "./_lib/birdeye.mjs";
import { fail, onlyGetOrPost, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";
import * as robinhood from "./_lib/providers/robinhood.mjs";
import { LOOKUPS_PER_GET, LOOKUPS_PER_JOB, known, missing, resolve, series } from "./_lib/timeline.mjs";

let job = null; // the lookup job in flight on this instance

const creationTime = (chain) => async (address) => {
  const data = await birdeye("/defi/token_creation_info", { address }, chain);
  return Number(data?.blockUnixTime) || null;
};

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!onlyGetOrPost(request, response)) return;
  const isJob = request.method === "POST";
  try {
    const chain = inputs.chain(request.query.chain);
    const token = request.query.token ? inputs.address(request.query.token, chain) : null;
    if (chain !== "robinhood") {
      return send(response, 200, { available: false, chain, reason: "The deploy timeline reads Robinhood's stock-token registry, which covers Robinhood Chain only." }, "public, s-maxage=3600");
    }
    const registry = await robinhood.stockTokens();
    if (!registry) {
      return send(response, 200, { available: false, chain, reason: "Robinhood's asset registry did not answer (or is turned off), so the deploy timeline is hidden." }, "no-store");
    }

    // the input token first, so its own date is ready even when the budget runs out
    const addresses = [...(token ? [token] : []), ...registry.map((r) => r.address)];
    let note = null;
    let lookups = 0;
    try {
      if (isJob && missing(addresses).length) {
        if (!job) {
          if (!(await guard(request, response, { heavy: true }))) return;
          job = resolve(addresses, creationTime(chain), LOOKUPS_PER_JOB).finally(() => { job = null; });
        }
        lookups = await job;
      } else if (token) {
        lookups = await resolve([token], creationTime(chain), LOOKUPS_PER_GET);
      }
    } catch (error) {
      note = `${error.message} Dates come from the saved list only.`;
    }
    const pending = missing(registry.map((r) => r.address)).length;

    const tokens = registry.map((r) => ({ ...r, deployed_unix: known(r.address) || null }));
    const { rows, first, last, peak } = series(tokens);
    const undated = tokens.filter((t) => !t.deployed_unix).length;
    const own = token ? registry.find((r) => r.address.toLowerCase() === token.toLowerCase()) : null;
    const ownUnix = token ? known(token) || null : null;

    return send(
      response,
      200,
      {
        available: true,
        chain,
        registry_assets: registry.length,
        dated: tokens.length - undated,
        undated,
        pending, // undated tokens a POST can still look up (the rest had no date on Birdeye)
        lookups,
        lookups_per_job: LOOKUPS_PER_JOB,
        first,
        last,
        peak,
        series: rows,
        token: token && {
          address: token,
          in_registry: Boolean(own),
          symbol: own?.symbol || null,
          multiplier: own?.multiplier ?? null,
          deployed_unix: ownUnix,
        },
        note,
        captured_at: new Date().toISOString(),
        source: `Robinhood asset registry (${robinhood.source}) · Birdeye Data /defi/token_creation_info · x-chain: ${chain}`,
      },
      isJob || pending ? "no-store" : "public, s-maxage=600, stale-while-revalidate=3600",
    );
  } catch (error) {
    return fail(response, error);
  }
}
