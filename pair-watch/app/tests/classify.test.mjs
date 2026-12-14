// The ttwo-gta6 preset's theme rules reproduce the engine's categories and clone families exactly:
// the same 29 real token names as the engine's tests/classify.test.mjs, now read from the preset file.
import test from "node:test";
import assert from "node:assert/strict";
import { fromPreset } from "../api/_lib/inputs.mjs";
import { makeClassifier, makeFamilyKey } from "../api/_lib/pairwatch.mjs";

const cfg = fromPreset("ttwo-gta6");
const classify = makeClassifier(cfg);
const familyKey = makeFamilyKey(cfg.familyAliases);

const cases = [
  ["DacityCoin", "DCTY", "coin", "dacity"],
  ["AudaCity", "DacityCoin", "coin", "dacity"],
  ["AudaCity Coin", "DCTY", "coin", "dacity"],
  ["Dacity Coin", "DACT", "coin", "dacity"],
  ["Apocrycoin", "APCY", "coin", "apocry"],
  ["Apocry Coin", "APY", "coin", "apocry"],
  ["Buncoin", "BNC", "coin", "bun"],
  ["Yukoncoin", "YUKON", "coin", "yukon"],
  ["Fleeca Dollar", "FD", "coin", "fleecadollar"],
  ["Vice City Dollar", "VCD", "coin", "vicecitydollar"],
  ["Shark Coin", "SHARK", "coin", "shark"],
  ["GTA6 CAT", "Mabel", "cast", "gta6cat"],
  ["Hugh Johnson", "HUGH", "cast", "hughjohnson"],
  ["Big Guy", "BIG", "cast", "bigguy"],
  ["Jason Duval", "JASON", "cast", "jasonduval"],
  ["GTA Hippo", "Lucia", "cast", "gtahippo"],
  ["GTA VI", "GTA6", "gta", "gtavi"],
  ["⭐⭐⭐⭐⭐⭐", "WANTED", "gta", "wanted"],
  ["Two Titties Way Oversized", "TTWO", "gta", "twotittieswayoversized"],
  ["Snapmatic", "Snapmatic", "gta", "snapmatic"],
  ["Jet Ski Rescue Dog", "Cooldog", "moment", "jetskirescuedog"],
  ["The Gooning Ape", "CLIVE", "cast", "thegooningape"],
  ["↑→↓←↑←↓→", "IMG", "moment", "img"],
  ["Launch on GTA VI", "LGTA6", "play", "launchongtavi"],
  ["Vice Club", "VC", "play", "viceclub"],
  ["Quit Your Job", "QUIT", "play", "quityourjob"],
  ["clippingGTA", "clipping", "play", "clippinggta"],
  ["Founder", "Founder", "other", "founder"],
  ["buckme", "b", "other", "buckme"],
];
for (const [name, symbol, cat, fam] of cases) {
  test(`${name} (${symbol})`, () => {
    assert.equal(classify(name, symbol), cat);
    assert.equal(familyKey(name, symbol), fam);
  });
}

test("an input without themes puts every coin in the other bucket", () => {
  const plain = fromPreset("anthropic-prestocks");
  assert.equal(makeClassifier(plain)("DacityCoin", "DCTY"), "other");
});
