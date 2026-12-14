// The weekly refresh keeps the saved snapshot when the new build is partial. No network calls.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshotProblems } from "../scripts/snapshot-check.mjs";

const app = fileURLToPath(new URL("..", import.meta.url));
const saved = JSON.parse(readFileSync(path.join(app, "presets/snapshots/solana.json"), "utf8"));
const copy = () => structuredClone(saved);

test("a full build passes; a partial one is named", () => {
  assert.deepEqual(snapshotProblems(copy(), saved), []);
  const down = copy();
  down.meta.providers.otc = "unavailable";
  down.rows = down.rows.filter((r) => r.id !== "otc");
  assert.deepEqual(snapshotProblems(down, saved), ["coin list not reached: otc", "launchpads missing: otc"]);
  const thin = copy();
  for (const row of thin.rows) if (row.daily.volume) row.daily.volume = row.daily.volume.map((v) => v * 0.4);
  assert.match(snapshotProblems(thin, saved).join(), /volume per day fell/);
});

test("the script leaves both files as they were, and --force saves", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "snapshot-"));
  try {
    cpSync(app, dir, { recursive: true });
    const files = ["presets/snapshots/solana.json", "presets/solana.json"].map((f) => path.join(dir, f));
    const read = () => files.map((f) => readFileSync(f, "utf8"));
    // two days instead of thirty: the same code path, much quicker
    const preset = JSON.parse(readFileSync(files[1], "utf8"));
    writeFileSync(files[1], JSON.stringify({ ...preset, inputs: { ...preset.inputs, days: 2 } }));
    const before = read();
    const run = (...more) => spawnSync(process.execPath, ["--import", path.join(dir, "tests/lists-down-stub.mjs"), path.join(dir, "scripts/save-snapshot.mjs"), "--preset", "solana", ...more],
      { env: { PATH: process.env.PATH, BIRDEYE_API_KEY: "placeholder" }, encoding: "utf8", timeout: 120_000 });
    const refused = run();
    assert.equal(refused.status, 1, refused.stderr);
    assert.match(refused.stderr, /Not saved, the old snapshot is kept/);
    assert.deepEqual(read(), before);
    const forced = run("--force");
    assert.equal(forced.status, 0, forced.stderr);
    assert.notDeepEqual(read(), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
