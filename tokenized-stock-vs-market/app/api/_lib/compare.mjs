// Engine: a stock token's price against its reference stock, bar by bar, including when the market is closed.
// Generalised from an earlier Birdeye Data tool and app.js:
//   - the reference at each bar is its latest close at or before that bar (carried forward while closed),
//     so over a weekend the gap is measured against Friday's last after-hours print (engine gapOf());
//   - Birdeye has no stock-exchange price. In market hours the same stock's other tokens track it closely
//     (median gap 0.07% in the engine's own NVDA check against Nasdaq), so the reference is their median
//     (providers/peers.mjs) while the market is open, and its last market-hours value, held, while it is
//     closed (marketHours()). All tokens can drift together at a weekend, so their live median would hide
//     the very move this app measures; it is drawn as a second line instead;
//   - "closed" is the US stock clock in New York time (Mon–Fri 4am–8pm ET trades, pre-market and
//     after-hours included, US market holidays and early closes marked); the 8pm–4am overnight venues
//     count as closed, as in the engine;
//   - per closed stretch: the token's move, the gap at its end, the reopening print and the share of the
//     reopening move the token had already priced (engine "priced by", for any stretch).

export const INTERVAL_SECONDS = { "5m": 300, "15m": 900, "1H": 3600 };
export const MIN_STRETCH_SECONDS = 3600;
export const APART_PCT = 1; // "apart" = token at least 1% from the reference (engine G.opened)
export const PRICED_MIN_MOVE_PCT = 0.5; // below this reopening move, "share priced" is not shown

/** Bar size for a window: fine for short, recent windows, coarser for long or old ones. */
export function pickInterval(from, to, now = Math.floor(Date.now() / 1000)) {
  const span = to - from;
  const recent = now - from <= 55 * 86400;
  if (span <= 5 * 86400 && recent) return "5m";
  if (span <= 20 * 86400 && recent) return "15m";
  return "1H";
}

const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" });

/* ── US market calendar (NYSE and Nasdaq rules), computed per year ── */
const dow = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
const nth = (y, m, weekday, n) => 1 + ((weekday - dow(y, m, 1) + 7) % 7) + (n - 1) * 7;
const lastMonday = (y, m) => { const end = new Date(Date.UTC(y, m, 0)).getUTCDate(); return end - ((dow(y, m, end) + 6) % 7); };
function goodFriday(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114; // Easter Sunday: month = n / 31, day = n % 31 + 1
  return new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1 - 2));
}
const calendars = new Map();
/** { closed, early }: sets of "month-day" the market is shut, or shuts at 1pm ET. */
export function marketCalendar(y) {
  if (calendars.has(y)) return calendars.get(y);
  const closed = new Set(), early = new Set();
  const add = (set, m, d) => set.add(`${m}-${d}`);
  // a holiday on Saturday is kept on Friday, on Sunday on Monday
  const observed = (m, d) => { const w = dow(y, m, d); add(closed, m, w === 6 ? d - 1 : w === 0 ? d + 1 : d); };
  if (dow(y, 1, 1) !== 6) observed(1, 1); // New Year's Day on a Saturday is not moved to 31 December
  add(closed, 1, nth(y, 1, 1, 3)); // Martin Luther King Jr. Day
  add(closed, 2, nth(y, 2, 1, 3)); // Washington's Birthday
  const gf = goodFriday(y);
  add(closed, gf.getUTCMonth() + 1, gf.getUTCDate());
  add(closed, 5, lastMonday(y, 5)); // Memorial Day
  if (y >= 2022) observed(6, 19); // Juneteenth
  observed(7, 4);
  add(closed, 9, nth(y, 9, 1, 1)); // Labor Day
  const thanksgiving = nth(y, 11, 4, 4);
  add(closed, 11, thanksgiving);
  observed(12, 25);
  add(early, 11, thanksgiving + 1);
  if (dow(y, 7, 3) >= 1 && dow(y, 7, 3) <= 4) add(early, 7, 3);
  if (dow(y, 12, 24) >= 1 && dow(y, 12, 24) <= 4) add(early, 12, 24);
  const out = { closed, early };
  calendars.set(y, out);
  return out;
}

/** US stock session at unix time t (New York time, daylight saving and holidays handled): regular, extended or closed. */
export function session(t) {
  const p = Object.fromEntries(ET.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  if (p.weekday === "Sat" || p.weekday === "Sun") return "closed";
  const calendar = marketCalendar(Number(p.year));
  const day = `${p.month}-${p.day}`;
  if (calendar.closed.has(day)) return "closed";
  // an early close: regular hours end at 1pm, after-hours at 5pm
  const [close, end] = calendar.early.has(day) ? [780, 1020] : [960, 1200];
  const m = (Number(p.hour) % 24) * 60 + Number(p.minute);
  if (m >= 570 && m < close) return "regular";
  if (m >= 240 && m < end) return "extended";
  return "closed";
}

/** The New York date of t while the market is open (4am to 8pm, or the early close), null while it is closed. */
export function openDay(t) {
  if (session(t) === "closed") return null;
  const p = Object.fromEntries(ET.formatToParts(new Date(t * 1000)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Only the bars printed while the US market was open, so carrying the last one forward holds it while closed. */
export const marketHours = (bars) => bars.filter((b) => session(b.t) !== "closed");

const round = (v, d = 4) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const pct = (a, b) => (a / b - 1) * 100;
const quantile = (arr, q) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/** Latest value at or before each time in `times` (both sorted ascending). */
function carry(times, bars) {
  let j = -1;
  return times.map((t) => {
    while (bars && j + 1 < bars.length && bars[j + 1].t <= t) j += 1;
    return j < 0 ? null : bars[j];
  });
}

/**
 * @param {{t,c,v}[]} token   Birdeye candles, sorted
 * @param {{provider, seconds, bars}|null} reference   what the token is measured against
 * @param {{bars}|null} live   optional second line: the other tokens' live median, against the same reference
 * @returns rows {t, c, v, ref, refT, gap, closed, fresh, live, liveGap}
 */
export function gapRows(token, reference, live = null) {
  const times = token.map((b) => b.t);
  const refAt = carry(times, reference?.bars);
  const liveAt = carry(times, live?.bars);
  return token.map((b, i) => {
    const r = refAt[i];
    const p = liveAt[i];
    const ref = r ? r.c : null;
    return {
      t: b.t,
      c: b.c,
      v: b.v || 0,
      ref,
      refT: r ? r.t : null,
      gap: ref ? pct(b.c, ref) : null,
      closed: session(b.t) === "closed",
      fresh: Boolean(r) && b.t - r.t < (reference?.seconds || 300), // the reference printed in this bar
      live: p ? p.c : null,
      liveGap: p && ref ? pct(p.c, ref) : null,
    };
  });
}

/** Runs of closed bars, at least an hour long, with the reopening that ends each. */
export function stretches(rows, seconds) {
  const out = [];
  let i = 0;
  while (i < rows.length) {
    if (!rows[i].closed) { i += 1; continue; }
    let j = i;
    while (j + 1 < rows.length && rows[j + 1].closed) j += 1;
    const group = rows.slice(i, j + 1);
    const before = rows[i - 1] || null;
    const after = rows[j + 1] || null;
    const last = group.at(-1);
    const start = group[0].t;
    const end = after ? after.t : last.t + seconds;
    if (end - start >= MIN_STRETCH_SECONDS) {
      const refBefore = group[0].ref;
      const tokenStart = before ? before.c : group[0].c;
      const widest = group.filter((r) => r.gap != null).reduce((m, r) => (!m || Math.abs(r.gap) > Math.abs(m.gap) ? r : m), null);
      // the other tokens may first trade a few bars after the reopen: take the first bar of this open run that has their price
      let first = null;
      for (let k = j + 1; k < rows.length && !rows[k].closed; k += 1) {
        if (rows[k].ref != null && rows[k].refT != null && rows[k].refT > (last.refT ?? -Infinity)) { first = rows[k]; break; }
      }
      const refReopen = first ? first.ref : null;
      const reopenMove = refReopen && refBefore ? pct(refReopen, refBefore) : null;
      const priced = reopenMove != null && Math.abs(reopenMove) >= PRICED_MIN_MOVE_PCT ? ((last.c - refBefore) / (refReopen - refBefore)) * 100 : null;
      out.push({
        start,
        end,
        minutes: Math.round((end - start) / 60),
        open_ended: !after,
        ref_before: round(refBefore),
        token_start: round(tokenStart),
        token_end: round(last.c),
        token_move_pct: round(pct(last.c, tokenStart), 2),
        gap_end_pct: round(last.gap, 2),
        others_end_pct: round(last.liveGap, 2), // the other tokens' own move by then
        widest_gap_pct: widest ? round(widest.gap, 2) : null,
        widest_at: widest ? widest.t : null,
        minutes_apart: group.filter((r) => r.gap != null && Math.abs(r.gap) >= APART_PCT).length * Math.round(seconds / 60),
        ref_reopen: round(refReopen),
        reopen_at: first ? first.t : null,
        reopen_move_pct: round(reopenMove, 2),
        gap_after_reopen_pct: first ? round(first.gap, 2) : null,
        priced_pct: round(priced, 1),
        volume_usd: round(group.reduce((s, r) => s + r.v, 0), 0),
      });
    }
    i = j + 1;
  }
  return out;
}

export function summary(rows, seconds) {
  const withRef = rows.filter((r) => r.gap != null);
  // "both traded" = the reference printed in the same bar (engine tracking: same 5-minute bar start)
  const open = withRef.filter((r) => !r.closed && r.fresh).map((r) => Math.abs(r.gap));
  const closed = withRef.filter((r) => r.closed);
  const widest = closed.reduce((m, r) => (!m || Math.abs(r.gap) > Math.abs(m.gap) ? r : m), null);
  const last = rows.at(-1) || null;
  // how far the token was from the other tokens themselves, live, while the market was closed
  const apart = closed.filter((r) => r.live).map((r) => Math.abs(pct(r.c, r.live)));
  return {
    bars: rows.length,
    open_bars: open.length,
    closed_bars: rows.filter((r) => r.closed).length,
    median_abs_gap_open_pct: round(quantile(open, 0.5), 3),
    p90_abs_gap_open_pct: round(quantile(open, 0.9), 3),
    widest_gap_closed_pct: widest ? round(widest.gap, 2) : null,
    widest_gap_closed_at: widest ? widest.t : null,
    minutes_apart_closed: closed.filter((r) => Math.abs(r.gap) >= APART_PCT).length * Math.round(seconds / 60),
    widest_gap_to_others_closed_pct: apart.length ? round(Math.max(...apart), 2) : null,
    volume_usd: round(rows.reduce((s, r) => s + r.v, 0), 0),
    volume_closed_usd: round(rows.filter((r) => r.closed).reduce((s, r) => s + r.v, 0), 0),
    last: last ? { t: last.t, c: round(last.c), ref: round(last.ref), ref_at: last.refT, gap_pct: round(last.gap, 2), closed: last.closed } : null,
  };
}

/** Largest gap between the token's USD candle and one of its pools' candles (engine usdg_pool_max_gap_pct). */
export function poolCheck(token, poolBars) {
  if (!poolBars?.length) return null;
  const tokenBy = new Map(token.map((b) => [b.t, b.c]));
  let pairs = poolBars.filter((p) => tokenBy.has(p.t) && p.c > 0).map((p) => [p.c, tokenBy.get(p.t)]);
  if (!pairs.length) return null;
  // a pool quoted the other way round (stable per token) reads as 1/price
  if (quantile(pairs.map(([p, c]) => p / c), 0.5) < 0.5) pairs = pairs.map(([p, c]) => [1 / p, c]);
  const gaps = pairs.map(([p, c]) => Math.abs(pct(p, c)));
  return { bars: gaps.length, max_abs_gap_pct: round(Math.max(...gaps), 2), median_abs_gap_pct: round(quantile(gaps, 0.5), 3) };
}

/** Compact rows for the browser: [t, close, ref, gap%, closed 0/1, other tokens live, their gap%, volume, ref print time]. */
export function packRows(rows) {
  return rows.map((r) => [r.t, round(r.c), round(r.ref), round(r.gap, 3), r.closed ? 1 : 0, round(r.live), round(r.liveGap, 3), round(r.v, 0), r.refT]);
}
