// Builds a preset live with the app's own engine and saves the result as the preset's snapshot, so the
// page opens on it without waiting. Same calculation as the live route; run it while Birdeye's meme
// list still holds the range (about 30 days).
//   BIRDEYE_API_KEY=... node scripts/save-snapshot.mjs --preset solana
//   ... --max-age-days 7     does nothing while the saved snapshot is younger than that
//   ... --force              saves even when the new build fails the checks below
// Measured on 2026-12-11 for 30 days: 6,617 Birdeye calls, 189,280 CU, 34 minutes, plus OTC's whole coin
// list. It stops at RADAR_MAX_CALLS calls (default 8,000) and prints its progress. The old snapshot is
// replaced only when the build is complete and passes scripts/snapshot-check.mjs (every coin list reached,
// no launchpad lost, no total below half); otherwise it exits 1 and leaves both files as they were.
// The preset's label and note get the new date.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdeye, capped } from "../api/_lib/birdeye.mjs";
import { fromRequest } from "../api/_lib/inputs.mjs";
import { createBuild } from "../api/_lib/radar.mjs";
import { snapshotProblems } from "./snapshot-check.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const presetId = arg("preset");
if (!presetId) { console.error("Usage: node scripts/save-snapshot.mjs --preset <id>"); process.exit(2); }
if (!process.env.BIRDEYE_API_KEY) { console.error("BIRDEYE_API_KEY is not set."); process.exit(2); }

const presetFile = path.join(appRoot, "presets", `${presetId}.json`);
const preset = JSON.parse(fs.readFileSync(presetFile, "utf8"));
const out = preset.snapshot || `presets/snapshots/${presetId}.json`;
const maxAge = Number(arg("max-age-days")) || 0;
if (maxAge && fs.existsSync(path.join(appRoot, out))) {
  const age = (Date.now() / 1000 - JSON.parse(fs.readFileSync(path.join(appRoot, out), "utf8")).meta.snapshotAt) / 86_400;
  if (age < maxAge) { console.log(`The saved snapshot is ${age.toFixed(1)} days old (limit ${maxAge}): nothing to do.`); process.exit(0); }
}
const cfg = fromRequest({ preset: presetId, live: "1" });
const maxCalls = Math.max(100, Math.round(Number(process.env.RADAR_MAX_CALLS) || 8000));
const build = createBuild(cfg, capped(birdeye(), maxCalls), { ohlcvMaxTokens: process.env.RADAR_OHLCV_MAX_TOKENS });
let status;
for (;;) {
  status = await build.step(30_000);
  if (status.status !== "building") break;
  const p = status.progress;
  console.log(`step ${p.stageNumber}/${p.stages} ${p.label}: ${p.done}/${p.total ?? "?"} · ${p.calls} calls · ${p.computeUnits} CU${p.warning ? ` · ${p.warning}` : ""}`);
}
if (status.status !== "ready") { console.error(`Build failed: ${status.error?.message}`); process.exit(1); }
const target = path.join(appRoot, out);
const saved = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, "utf8")) : null;
const problems = snapshotProblems(status.payload, saved);
if (problems.length && !process.argv.includes("--force")) {
  console.error(`Not saved, the old snapshot is kept. The new build looks partial:\n- ${problems.join("\n- ")}\nRun it again later. If the new numbers are right, add --force (that builds again).`);
  process.exit(1);
}
// written beside the file, then renamed over it, so a run that is stopped half way leaves the old one whole
const replace = (file, text) => { fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file); };
fs.mkdirSync(path.dirname(target), { recursive: true });
replace(target, JSON.stringify(status.payload));
console.log(`wrote ${out} · ${status.payload.meta.calls} calls · ${status.payload.meta.computeUnits} CU`);
const { days, snapshotAt } = status.payload.meta;
const day = (t, year) => new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
preset.label = `Solana: every launchpad, ${days.length} days to ${day(snapshotAt, true)} (saved)`;
preset.snapshot = out;
preset.snapshot_note = `Saved by scripts/save-snapshot.mjs (${days.length} complete UTC days, ${day(days[0])} to ${day(days.at(-1))}, plus ${day(snapshotAt)} so far). Build live to recount the last ${days.length} days.`;
replace(presetFile, `${JSON.stringify(preset, null, 2)}\n`);
console.log(`updated presets/${presetId}.json. Redeploy to publish the new snapshot.`);
