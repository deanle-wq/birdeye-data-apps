import { guard } from "./_lib/guard.mjs";
// GET /api/tags?address=<mint>[&chain=solana][&tags=smart_trader,kol][&hours=24]
// Card 5 · Wallet Tags Tracker: hourly buy and sell USD of tagged wallets (smart_trader, kol, sniper, dev) for one token,
// from GET /token/v1/wallet-tags-tracker. smart_trader is the cohort the money-flow cards call smart_money.
import { BirdeyeError, birdeye } from "./_lib/birdeye.mjs";
import { tagsCard } from "./_lib/flow.mjs";
import { allow, cacheHeader, fail, send } from "./_lib/http.mjs";
import * as inputs from "./_lib/inputs.mjs";

const FRAME = "1h";
const MAX_PAGES = 2; // 50 buckets per page; 48 hours fits one page, the second is a guard

export default async function handler(request, response) {
  if (!(await guard(request, response))) return;
  if (!allow(request, response, ["GET", "HEAD", "POST"])) return;
  try {
    const chain = inputs.chain(request.query.chain);
    const token = inputs.token(inputs.tokenParam(request.query));
    const tags = inputs.trackerTags(request.query.tags);
    const hours = inputs.hours(request.query.hours);
    const to = Math.floor(Date.now() / 1000);
    const from = to - hours * 3600;

    const groups = { tags: {} };
    let cursor = from;
    try {
      for (let page = 0; page < MAX_PAGES && cursor < to; page += 1) {
        const data = await birdeye("/token/v1/wallet-tags-tracker", {
          chain,
          params: { token_address: token, time_from: cursor, time_to: to, time_frame: FRAME, tags: tags.join(",") },
        });
        for (const tag of tags) groups.tags[tag] = [...(groups.tags[tag] || []), ...(data?.groups?.tags?.[tag] || [])];
        const next = Number(data?.next_time_from);
        if (!data?.has_more || !Number.isFinite(next) || next <= cursor) break;
        cursor = next;
      }
    } catch (error) {
      // Birdeye answers 400 "… is not supported on this endpoint" for majors (SOL, USDC, USDT, BONK): a note, not a failure.
      if (error instanceof BirdeyeError && error.status === 400 && /not supported/i.test(error.message)) {
        return send(response, 200, {
          card: "tags", chain, token, tags, hours, frame: FRAME, supported: false,
          note: "Birdeye's Wallet Tags Tracker does not cover this token (it skips majors such as SOL, USDC, USDT and BONK).",
          series: {}, totals: {}, captured_at: new Date().toISOString(), source: "GET /token/v1/wallet-tags-tracker",
        }, cacheHeader(request));
      }
      throw error;
    }
    const card = tagsCard(groups, tags, from, to);
    return send(response, 200, {
      card: "tags",
      chain,
      token,
      tags,
      hours,
      frame: FRAME,
      supported: true,
      window: { from, to },
      ...card,
      captured_at: new Date().toISOString(),
      source: "GET /token/v1/wallet-tags-tracker",
    }, cacheHeader(request));
  } catch (error) {
    return fail(response, error);
  }
}
