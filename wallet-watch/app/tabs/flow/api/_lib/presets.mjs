// The tab's presets as the server reads them (presets/index.json and presets/<id>.json).
// A GET may run a preset: its inputs are fixed, so a link cannot turn it into a new job.
import { readFileSync } from "node:fs";
import { InputError } from "./inputs.mjs";

const dir = new URL("../../presets/", import.meta.url);
const readJson = (name) => JSON.parse(readFileSync(new URL(name, dir), "utf8"));

/** The preset's file, or a 400 for an id that is not in presets/index.json. */
export function preset(id) {
  const name = String(id || "").trim();
  const { presets } = readJson("index.json");
  if (!presets.includes(name)) throw new InputError(`No preset called "${name.slice(0, 40)}".`);
  return readJson(`${name}.json`);
}
