// Runs every tab's own tests (tabs.json `test`, default "npm test"), one tab at a time.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const { tabs } = JSON.parse(readFileSync(join(root, "tabs.json"), "utf8"));
let failed = 0;
for (const tab of tabs) {
  if (!existsSync(join(root, tab.dir))) { console.log(`${tab.id}: not built yet`); continue; }
  const r = spawnSync(tab.test || "npm test", { cwd: join(root, tab.dir), shell: true, encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  const pass = (out.match(/ℹ pass (\d+)/) || [])[1];
  const fail = (out.match(/ℹ fail (\d+)/) || [])[1];
  console.log(`${tab.id}: ${r.status === 0 ? "ok" : "FAILED"}${pass ? ` (pass ${pass}, fail ${fail})` : ""}`);
  if (r.status !== 0) { failed += 1; console.log(out.split("\n").filter((l) => /✖|Error|FAIL/.test(l)).slice(0, 8).join("\n")); }
}
process.exit(failed ? 1 : 0);
