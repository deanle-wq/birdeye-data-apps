// The presets as validated /api/pulse inputs, so a GET can tell a preset read (free to load) from a read of
// the visitor's own inputs (started from the Load button, a POST under the heavy limit).
import { readFileSync } from "node:fs";
import * as inputs from "./inputs.mjs";

const dir = new URL("../../presets/", import.meta.url);
let loaded;

/** [{ id, input }] for every preset in presets/index.json. */
export function presets() {
  if (!loaded) {
    const index = JSON.parse(readFileSync(new URL("index.json", dir), "utf8"));
    loaded = index.presets.map((id) => {
      const p = JSON.parse(readFileSync(new URL(`${id}.json`, dir), "utf8")).inputs;
      return { id, input: inputs.pulse({ ...p, cards: p.cards.join(","), days: String(p.days) }) };
    });
  }
  return loaded;
}

/**
 * The preset whose read already holds this one: same chain, its cards or fewer, its days or fewer, and each
 * featured value (signature, account, token, owner) either unused or the preset's own. Null when none does.
 */
export function presetFor(input) {
  return presets().find(({ input: p }) =>
    p.chain === input.chain
    && input.cards.every((c) => p.cards.includes(c))
    && input.days <= p.days
    && ["signature", "account", "token", "owner"].every((k) => input[k] === null || input[k] === p[k])) || null;
}
