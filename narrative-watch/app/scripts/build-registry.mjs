// Build a preset's saved registry offline, so the app serves it without a live catch-up.
// Needed for any narrative older than a week, and before Birdeye's meme list drops it (~30 days).
//
//   BIRDEYE_API_KEY=... node scripts/build-registry.mjs --preset buffett --end now [--slices 10]
//
// --end now|<ISO>  freezes the window at that time and writes it into presets/<id>.json
// --slices N       walks the Solana window in N parallel time slices (default 10)
// --resume         continues the preset's saved registry (same window) instead of starting over
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { toConfig } from "../api/_lib/inputs.mjs";
import { buildSnapshot, currentRegistry, emptyRegistry } from "../api/_lib/narrative.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const id = arg("preset");
if (!id) { console.error("usage: node scripts/build-registry.mjs --preset <id> [--end now|ISO] [--slices N]"); process.exit(2); }
const presetFile = path.join(appRoot, "presets", `${id}.json`);
const preset = JSON.parse(fs.readFileSync(presetFile, "utf8"));
const endArg = arg("end");
if (endArg) preset.inputs.end = endArg === "now" ? new Date(Math.floor(Date.now() / 1000) * 1000).toISOString().replace(".000Z", "Z") : endArg;
const slices = Number(arg("slices")) || 10;
const resume = process.argv.includes("--resume");
const cfg = toConfig({ id, inputs: preset.inputs, copy: preset.copy, registry: resume ? preset.registry : null });
const log = (m) => console.log(new Date().toISOString().slice(11, 19), m);

const snapshot = await buildSnapshot({
  cfg, key: process.env.BIRDEYE_API_KEY,
  scanBudgetMs: Infinity, candleLimit: Infinity, revivedEverySeconds: 0, bscRefreshRows: Infinity, seed: resume ? null : emptyRegistry(cfg), slices, log,
});
const reg = currentRegistry(cfg);
const file = preset.registry || `presets/registries/${id}.json`;
fs.mkdirSync(path.dirname(path.join(appRoot, file)), { recursive: true });
fs.writeFileSync(path.join(appRoot, file), JSON.stringify(reg));
preset.registry = file;
fs.writeFileSync(presetFile, JSON.stringify(preset, null, 2) + "\n");
const { totals: t, meta } = snapshot;
log(`saved ${file} · ${meta.birdeye_calls} Birdeye calls · caught up ${meta.caught_up} · ${t.themed_after} matching of ${t.launches_after} launches since the start · baseline ${t.themed_before} in ${t.launches_before} · errors ${JSON.stringify(meta.chain_errors)}`);
