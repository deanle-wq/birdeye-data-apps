// Regenerate ../testdata/expected_outputs.json from this module (run after a deliberate rule change).
//   node js/make_expected.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { labelToken, oddsFor, priority, reason } from "./phase_tags.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const stats = JSON.parse(fs.readFileSync(path.join(root, "phase_stats.json"), "utf8"));
const dir = path.join(root, "testdata", "fixtures");
const out = {};
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
  const fx = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  // "now" = one hour after the last candle's hour, so every hour counts as closed
  const now = Math.floor(fx.candles[fx.candles.length - 1][0] / 3600) * 3600 + 3600;
  const L = labelToken({ candles: fx.candles, supply: fx.supply, startTs: fx.start, stats, now });
  out[fx.symbol] = {
    now,
    hours: L.hours.map((r) => {
      const o = oddsFor(r, stats);
      return { t: r.t, phase: r.phase, wave: r.wave, flags: r.flags, reason: reason(r), odds_scope: o.scope, risk: priority(r, o.odds) };
    }),
    alerts: L.alerts.map((a) => ({ t: a.t, from: a.from, to: a.to, wave: a.wave, reason: a.reason, odds_scope: a.odds?.scope ?? null, risk: a.risk })),
    current: { phase: L.now.phase, wave: L.now.wave, flags: L.now.flags, reason: L.now.reason, odds_scope: L.now.odds?.scope ?? null, risk: L.now.risk, since: L.now.since },
  };
}
fs.writeFileSync(path.join(root, "testdata", "expected_outputs.json"), JSON.stringify(out, null, 1) + "\n");
console.log(Object.entries(out).map(([k, v]) => `${k}: ${v.hours.length} hours, ${v.alerts.length} alerts`).join(" · "));
