// Write the saved page snapshot a preset falls back to when the live server cannot answer:
//   node scripts/write-snapshot.mjs ttwo-gta6                               -> presets/snapshots/ttwo-gta6.json
//   node scripts/write-snapshot.mjs ttwo-gta6 --from http://127.0.0.1:3000  (save from a running server)
// Without --from it reads the quote token's whole census in one go (as the engine's own script did with
// --full), so it can take a few minutes and a few thousand Birdeye calls for a busy quote token. With --from
// it polls that server's /api/pair?view=snapshot until the census there is complete, which costs nothing extra when
// the server is already warm. The key is read from app/.env or the environment. The snapshot holds the
// page payload only (500 most traded, 100 newest).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSnapshot } from "../api/_lib/pairwatch.mjs";
import { fromPreset, presetIds } from "../api/_lib/inputs.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
const id = process.argv[2];
if (!id || !presetIds().includes(id)) {
  console.error(`Usage: node scripts/write-snapshot.mjs <preset>   (one of ${presetIds().join(", ")})`);
  process.exit(1);
}
const log = (m) => console.log(new Date().toISOString().slice(11, 19), m);
const fromAt = process.argv.indexOf("--from");
const server = fromAt > 0 ? process.argv[fromAt + 1] : null;
if (fromAt > 0 && !/^https?:\/\/[^\s]+$/.test(server || "")) {
  console.error("--from needs the server's base URL, for example http://127.0.0.1:3000");
  process.exit(1);
}
let snapshot;
try {
  if (server) {
    for (let i = 0; i < 120 && !snapshot; i++) {
      const res = await fetch(`${server.replace(/\/$/, "")}/api/pair?view=snapshot&preset=${encodeURIComponent(id)}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      if (body.meta?.census?.complete && !body.meta.building) snapshot = body;
      else log(`census ${body.meta?.census?.pages_read} / ${body.meta?.census?.pages_total} pages`);
    }
    if (!snapshot) throw new Error("the census did not complete; run again");
  } else {
    snapshot = await buildSnapshot({ cfg: fromPreset(id), scanPages: Infinity, log });
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
delete snapshot.meta.stale_reason;
delete snapshot.meta.building;
snapshot.meta.mode = "saved";
const dir = path.join(root, "presets", "snapshots");
fs.mkdirSync(dir, { recursive: true });
const body = JSON.stringify(snapshot);
fs.writeFileSync(path.join(dir, `${id}.json.tmp`), body);
fs.renameSync(path.join(dir, `${id}.json.tmp`), path.join(dir, `${id}.json`));
const { totals: t, meta, quote, categories, families } = snapshot;
const usd = (v) => (v == null ? "n/a" : `$${Math.round(v).toLocaleString()}`);
console.log([
  `saved presets/snapshots/${id}.json in ${meta.build_ms} ms · ${meta.birdeye_calls} Birdeye calls · ${meta.markets_known.toLocaleString()} of ${meta.markets_total?.toLocaleString()} markets`,
  `tokens ${t.tokens.toLocaleString()} (traded 24h ${t.traded_24h.toLocaleString()}, graduated ${t.graduated.toLocaleString()}) · 24h volume ${usd(t.volume_24h)} · ${quote?.symbol} ${usd(quote?.volume_24h)}`,
  ...categories.map((c) => `${c.id.padEnd(8)} ${String(c.tokens).padStart(6)} tokens · ${usd(c.volume_24h)}`),
  ...families.slice(0, 5).map((f) => `family ${f.name} x${f.copies} · ${usd(f.volume_24h)}`),
  `errors ${JSON.stringify(meta.errors)} · page ${(body.length / 1024).toFixed(0)} KB`,
].join("\n"));
