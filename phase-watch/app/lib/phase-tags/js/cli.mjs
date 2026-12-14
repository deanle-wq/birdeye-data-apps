// Print the phase tag of each token, live from Birdeye, plus its recent phase changes.
//
//   node js/cli.mjs                                   # default preset
//   node js/cli.mjs --preset trending-sample
//   node js/cli.mjs <address> [<address> ...] [--chain solana] [--alert-hours 48] [--json]
//   node js/cli.mjs --list-presets
//
// Reads BIRDEYE_API_KEY from the environment or app/.env. Same output as python/cli.py.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PHASES } from "./phase_tags.mjs";
import { hasKey } from "./birdeye.mjs";
import { InputError, listPresets, loadPreset, resolveInputs } from "./inputs.mjs";
import { HISTORY_DAYS, TESTED_AGE_DAYS, tagToken } from "./live.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const USAGE = `Usage:
  node js/cli.mjs [address ...] [--chain solana] [--preset <id>] [--alert-hours 48] [--json]
  node js/cli.mjs --list-presets
With no address, the tokens of the preset (default: the first preset) are tagged.`;

function loadDotEnv(file = path.join(ROOT, ".env")) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

export function parseArgs(argv) {
  const out = { addresses: [], json: false, help: false, listPresets: false };
  const flags = { "--chain": "chain", "--preset": "preset", "--alert-hours": "alertHours" };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let value;
    if (arg.includes("=") && arg.startsWith("--")) [arg, value] = [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)];
    if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--list-presets") out.listPresets = true;
    else if (flags[arg]) {
      value ??= argv[++i];
      if (value === undefined) throw new InputError(`${arg} needs a value.`);
      out[flags[arg]] = value;
    } else if (arg.startsWith("--")) throw new InputError(`Unknown option ${arg}.`);
    else out.addresses.push(...arg.split(",").map((s) => s.trim()).filter(Boolean));
  }
  return out;
}

const utc = (ts) => `${new Date(ts * 1000).toLocaleString("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "")} UTC`;
const RISK = { high: "High risk", watch: "Elevated", info: "Normal" };
const pct = (v) => `${Math.round(v * 100)}%`;
const title = (t) => (t.label ? `${t.label} (${t.address.slice(0, 6)}…)` : `${t.address.slice(0, 6)}…`);

/** The text block for one tagged token (same lines as the package's example_live). */
export function formatTag(token, tag, { alertHours, now }) {
  const n = tag.result.now;
  const lines = [`${title(token)}  ${n.name} · wave ${n.wave}  ·  ${RISK[n.risk]}  ·  in this phase since ${utc(n.since)}`, n.reason];
  if (n.odds) {
    const o = n.odds.odds, b = n.odds.baseline;
    lines.push(`Past tokens (${n.odds.scope}, ${o.hours.toLocaleString("en-US")} hours): halved within 24h ${pct(o.halved_24h)} (all ${pct(b.halved_24h)}) · doubled within 72h ${pct(o.doubled_72h)} (${pct(b.doubled_72h)}) · dead within 72h ${pct(o.dead_72h)} (${pct(b.dead_72h)})`);
  } else lines.push(`Older than ${TESTED_AGE_DAYS} days: label from the last ${HISTORY_DAYS} days, no backtest odds.`);
  lines.push(`Flags: ${n.flags.join(", ") || "none"}  ·  LP check: ${n.lp ? `${n.lp.status} (${n.lp.ratio.toFixed(2)})` : "N/A"}`);
  lines.push("", `Phase changes, last ${alertHours} hours:`);
  const recent = recentAlerts(tag, alertHours, now).reverse();
  for (const a of recent) lines.push(`  ${utc(a.t)}  ${PHASES[a.from].name} → ${PHASES[a.to].name} (wave ${a.wave})  [${RISK[a.risk]}]  ${a.reason}`);
  if (!recent.length) lines.push("  none");
  return lines.join("\n");
}

export const recentAlerts = (tag, alertHours, now) => tag.result.alerts.filter((a) => a.t >= now - alertHours * 3600);

async function main(argv) {
  loadDotEnv();
  let args, inputs;
  try {
    args = parseArgs(argv);
    if (args.help) { console.log(USAGE); return 0; }
    if (args.listPresets) {
      for (const id of listPresets().presets) {
        const p = loadPreset(id);
        console.log(`${id.padEnd(18)} ${p.inputs.chain.padEnd(8)} ${p.label}`);
      }
      return 0;
    }
    inputs = resolveInputs(args);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (!hasKey()) {
    console.error("BIRDEYE_API_KEY is not set. Put it in app/.env or export it.");
    return 2;
  }
  const now = Math.floor(Date.now() / 1000);
  const { chain, alertHours, tokens, preset } = inputs;
  if (!args.json) console.log(`Phase tags · ${preset ? `preset ${preset} · ` : ""}${chain} · ${tokens.length} token${tokens.length === 1 ? "" : "s"} · ${utc(now)}\n`);
  const rows = [];
  let failed = 0;
  for (const token of tokens) {
    try {
      const tag = await tagToken(token.address, { chain, now });
      if (args.json) {
        rows.push({ address: token.address, label: token.label, chain, ok: true, created: tag.created, created_known: tag.createdKnown, tested: tag.tested, capped: tag.capped,
          candles: tag.candles, now: tag.result.now, alerts: recentAlerts(tag, alertHours, now) });
      } else console.log(`${formatTag(token, tag, { alertHours, now })}\n`);
    } catch (error) {
      failed += 1;
      if (args.json) rows.push({ address: token.address, label: token.label, chain, ok: false, error: error.message });
      else console.log(`${title(token)}  error: ${error.message}\n`);
    }
  }
  if (args.json) console.log(JSON.stringify(rows, null, 2));
  return failed ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(`Unexpected error: ${error.message}`); process.exitCode = 1; });
}
