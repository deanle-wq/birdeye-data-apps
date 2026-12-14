// Launchpad identity for tokens that Birdeye files under a shared rail (port of the League's
// attribution.py and the Radar's Ctx class). Every name and address comes from the chain profile
// (presets/chains/<chain>.json); this module only applies the rules:
//   1. a coin in a registry that matches any rail (OTC, Hooked) belongs to that registry's row;
//   2. otherwise the rail (Birdeye meme_info.source) decides: a rail-specific registry (Sapling on
//      pump.fun), then the platform name, then the fee claimer of the token's DBC pool config,
//      then the rail's own row. Tokens on unknown rails land in the group row ("Other launchpads").

export const ACCOUNT_DETAIL_MULTIPLE = "/blockchain/v1/account/detail/multiple";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function b58(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  return "1".repeat(zeros) + out;
}

/** quote_mint, fee_claimer and leftover_receiver from a Meteora DBC PoolConfig account (Anchor layout). */
export function decodePoolConfig(dataB64) {
  const raw = Buffer.from(dataB64, "base64");
  return { quote_mint: b58(raw.subarray(8, 40)), fee_claimer: b58(raw.subarray(40, 72)), leftover_receiver: b58(raw.subarray(72, 104)) };
}

export const accountMultipleCu = (count) => Math.ceil(5 * Math.sqrt(count));

/** Decode one batch (up to 100) of pool configs into `cache` (address → decoded config or null). */
export async function decodeBatch(client, chain, batch, cache) {
  const data = (await client.post(ACCOUNT_DETAIL_MULTIPLE, { chain, body: { addresses: batch }, cu: accountMultipleCu(batch.length) })) || {};
  for (const addr of batch) {
    const acc = data[addr];
    cache.set(addr, acc && acc.data && acc.name === "PoolConfig" ? decodePoolConfig(acc.data) : null);
  }
}

export const configOf = (item) => item?.meme_info?.pool?.config || null;
export const feeClaimer = (item, configs) => configs.get(configOf(item))?.fee_claimer || null;

/** Fee claimers that created at least `minTokens` tokens with at least `minGradShare` graduated: clone farms. */
export function farmClaimers(items, configs, { minTokens, minGradShare }) {
  const by = new Map();
  for (const it of items) {
    const fc = feeClaimer(it, configs);
    if (!fc) continue;
    if (!by.has(fc)) by.set(fc, []);
    by.get(fc).push(Boolean(it.meme_info?.graduated));
  }
  const out = new Set();
  for (const [fc, grads] of by) {
    if (grads.length >= minTokens && grads.filter(Boolean).length / grads.length >= minGradShare) out.add(fc);
  }
  return out;
}

/**
 * Turns a meme/list row into a launchpad row id, from the chain profile and the registries read
 * for this build (`registries`: id → Set of mints; a missing registry is simply empty).
 */
export class Lineup {
  constructor(profile, registries, configs) {
    this.profile = profile;
    this.configs = configs;
    this.rails = new Map(profile.rails.map((r) => [r.source, r]));
    this.claimers = profile.fee_claimers || {};
    this.groupMembers = profile.fee_claimer_group || {};
    this.unnamed = new Set((profile.unnamed_platforms || []).map((n) => n.toLowerCase()));
    this.anyRail = [];
    this.byRail = new Map();
    for (const reg of profile.registries || []) {
      const mints = registries[reg.id] || new Set();
      if (reg.match === "any") this.anyRail.push([reg.row, mints]);
      else for (const source of reg.match || []) {
        if (!this.byRail.has(source)) this.byRail.set(source, []);
        this.byRail.get(source).push([reg.row, mints]);
      }
    }
  }

  claimerRow(item) {
    return this.claimers[feeClaimer(item, this.configs) || ""] || null;
  }

  assign(item) {
    const info = item.meme_info || {};
    const address = item.address;
    for (const [row, mints] of this.anyRail) if (mints.has(address)) return row;
    const rail = this.rails.get(info.source);
    if (!rail) return this.profile.group_row;
    for (const [row, mints] of this.byRail.get(info.source) || []) if (mints.has(address)) return row;
    const name = String(info.platform_name || "").trim().toLowerCase();
    if (rail.platform_rows && Object.hasOwn(rail.platform_rows, name)) return rail.platform_rows[name];
    if (rail.fee_claimers) {
      const row = this.claimerRow(item) || rail.row;
      return this.groupMembers[row] ? this.profile.group_row : row;
    }
    return rail.row;
  }

  /** Name of the launchpad inside the group row, else null. */
  member(item) {
    const info = item.meme_info || {};
    const rail = this.rails.get(info.source);
    if (rail?.member) return rail.member;
    if (rail?.fee_claimers) return this.groupMembers[this.claimerRow(item) || ""] || null;
    const name = String(info.platform_name || "").trim();
    if (this.unnamed.has(name.toLowerCase())) {
      const pid = info.platform_id || "";
      const label = this.profile.unnamed_label || "Unnamed";
      return pid ? `${label} ${pid.slice(0, 4)}…${pid.slice(-4)}` : `${label} (no platform id)`;
    }
    return name;
  }
}
