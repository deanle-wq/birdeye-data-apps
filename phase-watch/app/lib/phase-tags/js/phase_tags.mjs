// phase-tags v1 · JavaScript (ES module, no dependencies, Node 18+ or any modern browser)
//
// Turns Birdeye 15-minute candles into one phase tag per hour (FOMO, running, cooling off,
// holding below peak, basing, dumping, finding a floor, rug, post-rug, dead), a wave number,
// flags, a plain-English reason, backtest odds, a risk level and debounced phase-change alerts.
//
// Same rules as python/phase_tags.py; both reproduce
// ../testdata/expected_outputs.json exactly. Every value at hour i uses hours <= i only.

export const T = {
  WAVE_RISE: 1.0,       // +100% from a confirmed low starts a new wave
  WAVE_DROP: 0.5,       // -50% from a leg peak confirms the peak (wave over)
  RUG_DROP: 0.6,        // >= 60% fall within 1 hour, on 15m closes
  RUG_FROM_PEAK: 0.5,   // the crash must start from >= 50% of the leg peak
  RUG_MIN_MCAP: 300e3,  // ignore crashes below $300K market cap
  DEAD_VOL_24H: 10e3,
  FOMO_RET_1H: 0.2, FOMO_VR_1H: 3.0,
  FOMO_RET_4H: 0.5, FOMO_VR_4H: 2.0,
  BASE_MIN_HOURS: 24,
  BASE_MAX_RANGE: 0.6,  // 24h high/low of closes <= 1.6x
  RUG_SEVERE: 0.9,
  CHURN_TURNOVER: 1.0,  // 24h volume >= market cap
  BLOWOFF_RET24: 2.0,   // +200% in 24h
  DEEP_DD: 0.95,        // 95% under ATH
  CONSOL_MIN_HOURS: 24, CONSOL_MAX_RANGE: 0.35,
};

const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);

/** 15m candles [ts, o, h, l, c, v_usd] -> hourly bars from startTs, forward-filled,
 *  each with the largest 1-hour crash (on 15m closes) that landed inside it. */
export function hourly(candles, startTs) {
  candles = candles.filter((c) => c[0] >= startTs - 3600);
  if (!candles.length) return [];
  const by = new Map();
  for (const c of candles) {
    const k = Math.floor(c[0] / 3600) * 3600;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(c);
  }
  const crash = new Map();
  for (let j = 0; j < candles.length; j++) {
    const prev = candles.slice(Math.max(0, j - 4), j);
    if (!prev.length) continue;
    const hi = Math.max(...prev.map((x) => x[4]));
    const drop = hi > 0 ? 1 - candles[j][4] / hi : 0;
    const hk = Math.floor(candles[j][0] / 3600) * 3600;
    if (drop > (crash.get(hk)?.[0] ?? 0)) crash.set(hk, [drop, hi]);
  }
  const keys = [...by.keys()];
  const end = Math.max(...keys);
  const out = [];
  let lastC = null;
  for (let t = Math.min(...keys); t <= end; t += 3600) {
    const rows = by.get(t);
    let o, h, l, c, v;
    if (rows) {
      rows.sort((a, b) => a[0] - b[0]);
      o = rows[0][1]; c = rows[rows.length - 1][4];
      h = Math.max(...rows.map((r) => r[2])); l = Math.min(...rows.map((r) => r[3]));
      v = sum(rows, (r) => r[5]);
      lastC = c;
    } else {
      o = h = l = c = lastC; v = 0;
    }
    const cr = crash.get(t) ?? [0, 0];
    out.push({ t, o, h, l, c, v, crash: cr[0], crashFrom: cr[1] });
  }
  return out;
}

/** One row per bar: phase, wave, flags and the numbers behind them. */
export function classify(bars, supply) {
  const res = [];
  let zzState = 'up', zzMax = bars[0].c, zzMin = bars[0].c, zzMaxI = 0, zzMinI = 0;
  let wavesDone = 0, ath = bars[0].c, rug = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], c = b.c;
    ath = Math.max(ath, c);
    if (zzState === 'up') {
      if (c > zzMax) { zzMax = c; zzMaxI = i; }
      if (c <= zzMax * (1 - T.WAVE_DROP)) { zzState = 'down'; zzMin = c; zzMinI = i; wavesDone += 1; }
    } else {
      if (c < zzMin) { zzMin = c; zzMinI = i; }
      if (c >= zzMin * (1 + T.WAVE_RISE)) { zzState = 'up'; zzMax = c; zzMaxI = i; }
    }
    const w = bars.slice(Math.max(0, i - 23), i + 1);
    const v24 = sum(w, (x) => x.v);
    const vavgPrev = i ? sum(bars.slice(Math.max(0, i - 24), i), (x) => x.v) / Math.max(1, Math.min(24, i)) : 0;
    const vr1 = vavgPrev > 0 ? b.v / vavgPrev : 0;
    const v4 = sum(bars.slice(Math.max(0, i - 3), i + 1), (x) => x.v);
    const vr4 = vavgPrev > 0 ? (v4 / 4) / vavgPrev : 0;
    const ret = (n) => (i >= n && bars[i - n].c ? c / bars[i - n].c - 1 : null);
    const r1 = ret(1), r4 = ret(4), r24 = ret(24);
    const closes24 = w.map((x) => x.c);
    const rng24 = Math.max(...closes24) / Math.min(...closes24) - 1;
    const hi6 = Math.max(...bars.slice(Math.max(0, i - 5), i + 1).map((x) => x.c));
    const mc = c * supply;
    const legPeak = zzMax;
    if (b.crash >= T.RUG_DROP && b.crashFrom * supply >= T.RUG_MIN_MCAP
        && b.crashFrom >= T.RUG_FROM_PEAK * Math.max(legPeak, b.crashFrom)) {
      rug = { i, pre: b.crashFrom, low: c, lowI: i, drop: b.crash };
    }
    if (rug) {
      if (c < rug.low) { rug.low = c; rug.lowI = i; }
      if (c >= 0.5 * rug.pre) rug = null;
    }
    const hrsLow = i - zzMinI;
    let ph;
    if (v24 < T.DEAD_VOL_24H && i >= 24) ph = 'DEAD';
    else if (rug && i - rug.i < 6) ph = 'RUG_NOW';
    else if (((r1 !== null && r1 >= T.FOMO_RET_1H && vr1 >= T.FOMO_VR_1H)
              || (r4 !== null && r4 >= T.FOMO_RET_4H && vr4 >= T.FOMO_VR_4H)) && c >= 0.9 * hi6) ph = 'FOMO';
    else if (rug) {
      const quiet = i - rug.lowI >= T.BASE_MIN_HOURS && rng24 <= T.BASE_MAX_RANGE;
      ph = quiet ? 'POST_RUG_ACCUM' : 'POST_RUG_DRIFT';
    } else if (zzState === 'up') {
      if (c <= 0.8 * zzMax && i - zzMaxI >= 3) {
        ph = i - zzMaxI >= T.CONSOL_MIN_HOURS && rng24 <= T.CONSOL_MAX_RANGE ? 'CONSOLIDATING' : 'COOLING';
      } else ph = 'RUNNING';
    } else if (hrsLow < 6) ph = 'DUMPING';
    else if (hrsLow < T.BASE_MIN_HOURS || rng24 > T.BASE_MAX_RANGE) ph = 'BOTTOMING';
    else ph = 'BASE';
    const wave = zzState === 'up' ? wavesDone + 1 : wavesDone;
    const flags = [];
    if (ph.startsWith('RUG') || ph.startsWith('POST_RUG')) flags.push(rug && rug.drop >= T.RUG_SEVERE ? 'rug_severe' : 'crash');
    if (mc && v24 / mc >= T.CHURN_TURNOVER) flags.push('churn');
    if (r24 !== null && r24 >= T.BLOWOFF_RET24) flags.push('blowoff');
    if (1 - c / ath >= T.DEEP_DD) flags.push('deep');
    res.push({
      t: b.t, c, mc, v24, v1: b.v, r1, r4, r24, vr1, vr4, rng24, phase: ph, wave, flags, leg: zzState,
      ddAth: 1 - c / ath, athMc: ath * supply,
      legPeakMc: zzMax * supply, legLowMc: zzMin * supply,
      hrsSincePeak: i - zzMaxI, hrsSinceLow: hrsLow, lowIsStart: wavesDone === 0 && zzMinI === 0,
      rug: rug ? { drop: rug.drop, hrsAgo: i - rug.i, preMc: rug.pre * supply, lowMc: rug.low * supply, hrsSinceLow: i - rug.lowI } : null,
    });
  }
  return res;
}

/** Display names (English, Vietnamese) and colour family of every phase code. */
export const PHASES = {
  FOMO: { name: "FOMO", vi: "Đang FOMO", family: "rising" },
  RUNNING: { name: "Running", vi: "Đang chạy sóng", family: "rising" },
  COOLING: { name: "Cooling off", vi: "Sóng đang hạ nhiệt", family: "pause" },
  CONSOLIDATING: { name: "Holding below peak", vi: "Đi ngang dưới đỉnh", family: "pause" },
  BASE: { name: "Basing", vi: "Đã xả xong, đang tích luỹ", family: "pause" },
  DUMPING: { name: "Dumping", vi: "Đang xả", family: "falling" },
  BOTTOMING: { name: "Finding a floor", vi: "Đang dò đáy", family: "falling" },
  RUG_NOW: { name: "Rug", vi: "Vừa sập / rug", family: "falling" },
  POST_RUG_DRIFT: { name: "Rugged, drifting", vi: "Đã rug, đang trôi", family: "falling" },
  POST_RUG_ACCUM: { name: "Rugged, bought back", vi: "Đã rug nhưng có người gom lại", family: "falling" },
  DEAD: { name: "Dead", vi: "Đã chết", family: "dead" },
};
export const CODES = Object.keys(PHASES);

/* ── formatting for reason lines ── */
export function usd(v) {
  if (v == null || !Number.isFinite(v)) return "N/A";
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(0)}K` : a.toFixed(0);
  return `${v < 0 ? "-" : ""}$${s}`;
}
const pct = (v) => `${Math.round(v * 100)}%`;
const hrs = (h) => (h >= 48 ? `${Math.round(h / 24)} days` : h === 1 ? "1 hour" : `${h} hours`);
const ago = (h) => (h === 0 ? "this hour" : `${hrs(h)} ago`);

/** Plain sentence: the numbers that put the token in this phase. */
export function reason(r) {
  const fromPeak = 1 - r.mc / r.legPeakMc;
  switch (r.phase) {
    case "FOMO":
      return r.r1 !== null && r.r1 >= 0.2 && r.vr1 >= 3
        ? `Up ${pct(r.r1)} in the last hour on ${r.vr1.toFixed(1)}x its usual hourly volume, at its 6-hour high.`
        : `Up ${pct(r.r4)} in 4 hours on ${r.vr4.toFixed(1)}x its usual volume, at its 6-hour high.`;
    case "RUNNING": {
      const off = r.mc / r.legLowMc - 1;
      const from = r.lowIsStart ? (r.capped ? "where the 30-day window starts" : "its first trades") : `the wave low of ${usd(r.legLowMc)}`;
      const top = fromPeak > 0.02 ? `${pct(fromPeak)} under the wave high of ${usd(r.legPeakMc)}` : "at the wave high";
      return off >= 0.05 ? `Wave ${r.wave} is running: up ${pct(off)} from ${from}, ${top}.` : `Wave ${r.wave} is still rising overall, ${top}.`;
    }
    case "COOLING":
      return `${pct(fromPeak)} under the wave ${r.wave} peak of ${usd(r.legPeakMc)}, set ${ago(r.hrsSincePeak)}.`;
    case "CONSOLIDATING":
      return `${pct(fromPeak)} under the wave ${r.wave} peak of ${usd(r.legPeakMc)} for ${hrs(r.hrsSincePeak)}, inside a ${pct(r.rng24)} range over the last 24 hours.`;
    case "DUMPING":
      return `Down ${pct(fromPeak)} from the wave ${r.wave} peak of ${usd(r.legPeakMc)}, with a new low ${ago(r.hrsSinceLow)}.`;
    case "BOTTOMING":
      return `Wave ${r.wave} peaked at ${usd(r.legPeakMc)} and fell to ${usd(r.legLowMc)}. No new low for ${hrs(r.hrsSinceLow)}; now ${pct(r.mc / r.legLowMc - 1)} off that low.`;
    case "BASE": {
      const off = r.mc / r.legLowMc - 1;
      return `Wave ${r.wave} peaked at ${usd(r.legPeakMc)} and fell to ${usd(r.legLowMc)}. No new low for ${hrs(r.hrsSinceLow)}, inside a ${pct(r.rng24)} range over 24 hours; now ${pct(off)} off the low${off >= 0.5 ? " (a new wave starts at +100%)" : ""}.`;
    }
    case "RUG_NOW":
      return `Fell ${pct(r.rug.drop)} within one hour from ${usd(r.rug.preMc)}, ${ago(r.rug.hrsAgo)}.`;
    case "POST_RUG_ACCUM":
      return `Rugged ${pct(r.rug.drop)} ${ago(r.rug.hrsAgo)}. No new low for ${hrs(r.rug.hrsSinceLow)}, still under half the ${usd(r.rug.preMc)} it fell from.`;
    case "POST_RUG_DRIFT":
      return `Rugged ${pct(r.rug.drop)} ${ago(r.rug.hrsAgo)} and still under half the ${usd(r.rug.preMc)} it fell from.`;
    case "DEAD":
      return `Only ${usd(r.v24)} traded in the last 24 hours.`;
    default:
      return "";
  }
}

/** Most specific backtest bucket with enough hours, plus the matching baseline.
 *  `stats` is phase_stats.json (written by backtest.py --stats-out). */
export function oddsFor(r, stats, { minHours = 200 } = {}) {
  const ok = (o) => o && o.hours >= minHours;
  const big = r.mc >= 1e6;
  const base = big ? stats.baseline.mcap_1m : stats.baseline.all;
  const churn = stats.phase_churn[r.phase];
  if (r.flags.includes("churn") && ok(churn)) return { odds: churn, scope: `${PHASES[r.phase].name} with 24h volume above market cap`, baseline: stats.baseline.all };
  if (r.phase === "FOMO") {
    const w = stats.fomo_wave[r.wave <= 1 ? "1" : "2+"];
    if (ok(w)) return { odds: w, scope: r.wave <= 1 ? "FOMO in a first wave" : "FOMO in a second or later wave", baseline: stats.baseline.all };
  }
  const p = stats.phase[r.phase];
  if (big && ok(p.mcap_1m)) return { odds: p.mcap_1m, scope: `${PHASES[r.phase].name} at $1M+ market cap`, baseline: base };
  return { odds: p.all, scope: PHASES[r.phase].name, baseline: stats.baseline.all };
}

/** high / watch / info, from how often this bucket halved within 24h. */
export function priority(r, odds, extra = {}) {
  if (r.phase === "RUG_NOW" || extra.lpPulled) return "high";
  if (r.phase === "DEAD" || !odds) return "info";
  const h = odds.halved_24h;
  return h >= 0.2 ? "high" : h >= 0.12 ? "watch" : "info";
}

/** Phase changes, announced once the new phase holds two closed hours (FOMO and rugs at once). */
export function phaseChanges(lab, closedUntil) {
  const out = [];
  let shown = lab[0]?.phase;
  for (let i = 1; i < lab.length; i++) {
    if (lab[i].t + 3600 > closedUntil) break; // only closed hours
    const p = lab[i].phase;
    if (p === shown) continue;
    const immediate = p === "RUG_NOW" || p === "FOMO";
    if (immediate || p === lab[i - 1].phase) {
      out.push({ i, from: shown, to: p });
      shown = p;
    }
  }
  return out;
}

/** LP check from /defi/v3/liquidity/history/token items (newest first) and the 15m candles. */
export function lpCheck(liqItems, candles) {
  // AMM pools keep liquidity in step with the square root of price; a gap means LP moved.
  const items = (liqItems || []).filter((x) => Number.isFinite(x.liquidity_usd));
  if (items.length < 30 || !candles.length) return null;
  const latest = items[0];
  const back = items.reduce((best, x) => (Math.abs(x.unix_time - (latest.unix_time - 3600)) < Math.abs(best.unix_time - (latest.unix_time - 3600)) ? x : best), items[0]);
  if (latest.unix_time - back.unix_time < 2400) return null;
  const priceAt = (ts) => { let p = null; for (const c of candles) { if (c[0] <= ts) p = c[4]; else break; } return p; };
  const p0 = priceAt(back.unix_time), p1 = priceAt(latest.unix_time);
  if (!p0 || !p1 || !back.liquidity_usd) return null;
  const ratio = (latest.liquidity_usd / back.liquidity_usd) / Math.sqrt(p1 / p0);
  return { ratio: Math.round(ratio * 1000) / 1000, liqNow: latest.liquidity_usd, liqBefore: back.liquidity_usd, minutes: Math.round((latest.unix_time - back.unix_time) / 60),
           status: ratio <= 0.8 ? "pulled" : ratio >= 1.2 ? "added" : "normal" };
}

/**
 * One call for a token: tags every hour, then returns the current tag, every hour, and the
 * debounced phase changes over closed hours.
 *
 * @param {object} o
 * @param {Array<[number,number,number,number,number,number]>} o.candles 15m [unix_time, o, h, l, c, v_usd], oldest first
 * @param {number} o.supply market cap / price
 * @param {number} o.startTs where wave counting starts (launch, or now - 30 days for old tokens)
 * @param {object} o.stats phase_stats.json
 * @param {number} [o.now] unix seconds; hours ending after it are not "closed"
 * @param {boolean} [o.tested] false for tokens older than 90 days: no odds, no "deep" flag
 * @param {boolean} [o.capped] true when startTs cuts off the token's real start
 * @param {Array} [o.liquidity] /defi/v3/liquidity/history/token items, for the LP check
 */
export function labelToken({ candles, supply, startTs, stats, now = Math.floor(Date.now() / 1000), tested = true, capped = false, liquidity = null }) {
  const bars = hourly(candles, startTs);
  if (bars.length < 3) return null;
  const lab = classify(bars, supply);
  for (const x of lab) {
    x.capped = capped;
    if (!tested) x.flags = x.flags.filter((f) => f !== "deep");
  }
  const r = lab[lab.length - 1];
  const lp = liquidity ? lpCheck(liquidity, candles) : null;
  const o = tested ? oddsFor(r, stats) : null;
  let s = lab.length - 1;
  while (s > 0 && lab[s - 1].phase === r.phase) s--;
  const closedUntil = Math.floor(now / 3600) * 3600;
  const alerts = phaseChanges(lab, closedUntil).map((c) => {
    const x = lab[c.i];
    const xo = tested ? oddsFor(x, stats) : null;
    // stamped at the close of the hour that confirmed it
    return { t: x.t + 3600, from: c.from, to: c.to, wave: x.wave, mc: x.mc, flags: x.flags, reason: reason(x), odds: xo, risk: priority(x, xo?.odds) };
  });
  return {
    now: { ...r, name: PHASES[r.phase].name, vi: PHASES[r.phase].vi, family: PHASES[r.phase].family, since: lab[s].t,
           reason: reason(r), odds: o, risk: priority(r, o?.odds, { lpPulled: lp?.status === "pulled" }), lp },
    hours: lab,
    alerts,
  };
}
