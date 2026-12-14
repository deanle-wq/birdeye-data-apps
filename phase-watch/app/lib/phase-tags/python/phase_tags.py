"""phase-tags v1 · Python (standard library only, Python 3.8+)

Turns Birdeye 15-minute candles into one phase tag per hour (FOMO, running, cooling off,
holding below peak, basing, dumping, finding a floor, rug, post-rug, dead), a wave number,
flags, a plain-English reason, backtest odds, a risk level and debounced phase-change alerts.

Same rules as js/phase_tags.mjs; both reproduce
../testdata/expected_outputs.json exactly. Every value at hour i uses hours <= i only.

    from phase_tags import label_token, load_stats
    out = label_token(candles, supply, start_ts, load_stats())
    out['now']['phase'], out['now']['reason'], out['alerts']
"""
import json
import math
import os
import time
from decimal import Decimal, ROUND_HALF_UP

# Thresholds calibrated on 259 pump.fun graduates (Aug-Nov 2026), see ../../backtest.py
WAVE_RISE = 1.00      # +100% from a confirmed low starts a new wave
WAVE_DROP = 0.50      # -50% from a leg peak confirms the peak (wave over)
RUG_DROP = 0.60       # >= 60% fall within 1 hour, on 15m closes
RUG_FROM_PEAK = 0.50  # the crash must start from >= 50% of the leg peak
RUG_MIN_MCAP = 300e3  # ignore crashes below $300K market cap (bonding-curve noise)
DEAD_VOL_24H = 10e3
FOMO_RET_1H, FOMO_VR_1H = 0.20, 3.0
FOMO_RET_4H, FOMO_VR_4H = 0.50, 2.0
BASE_MIN_HOURS = 24
BASE_MAX_RANGE = 0.60  # 24h high/low of closes <= 1.6x
RUG_SEVERE = 0.90     # >= 90%: only 7% ever regain half the pre-crash price
CHURN_TURNOVER = 1.0  # 24h volume >= market cap
BLOWOFF_RET24 = 2.0   # +200% in 24h
DEEP_DD = 0.95        # 95% under ATH
CONSOL_MIN_HOURS, CONSOL_MAX_RANGE = 24, 0.35


def hourly(candles, start_ts):
    """15m candles [ts,o,h,l,c,v_usd] -> hourly bars, forward-filled, from start_ts.
    Also returns the max 1-hour crash seen inside each hour (from 15m data)."""
    candles = [c for c in candles if c[0] >= start_ts - 3600]
    if not candles:
        return []
    by = {}
    for ts, o, h, l, c, v in candles:
        by.setdefault(ts // 3600 * 3600, []).append((ts, o, h, l, c, v))
    # 1h crash on closes (wicks bounce back too often to call a rug):
    # drop from the best close of the previous 4 x 15m candles to this close
    crash = {}
    for j in range(len(candles)):
        prev = candles[max(0, j - 4):j]
        if not prev:
            continue
        hi = max(x[4] for x in prev)
        drop = 1 - candles[j][4] / hi if hi > 0 else 0
        hk = candles[j][0] // 3600 * 3600
        if drop > crash.get(hk, (0, 0))[0]:
            crash[hk] = (drop, hi)
    out, t, last_c = [], min(by), None
    end = max(by)
    while t <= end:
        rows = by.get(t)
        if rows:
            rows.sort()
            o, c = rows[0][1], rows[-1][4]
            h, l = max(r[2] for r in rows), min(r[3] for r in rows)
            v = sum(r[5] for r in rows)
            last_c = c
        else:
            o = h = l = c = last_c
            v = 0.0
        cr = crash.get(t, (0, 0))
        out.append({'t': t, 'o': o, 'h': h, 'l': l, 'c': c, 'v': v, 'crash': cr[0], 'crash_from': cr[1]})
        t += 3600
    return out


def classify(bars, supply):
    """One dict per hourly bar: phase, wave, flags and the numbers behind them."""
    res = []
    zz_state, zz_max, zz_min, zz_max_i, zz_min_i = 'up', bars[0]['c'], bars[0]['c'], 0, 0
    waves_done = 0
    ath = bars[0]['c']
    rug = None  # dict(i, pre, low, low_i, drop)
    for i, b in enumerate(bars):
        c = b['c']
        ath = max(ath, c)
        # causal zigzag
        if zz_state == 'up':
            if c > zz_max:
                zz_max, zz_max_i = c, i
            if c <= zz_max * (1 - WAVE_DROP):
                zz_state, zz_min, zz_min_i = 'down', c, i
                waves_done += 1
        else:
            if c < zz_min:
                zz_min, zz_min_i = c, i
            if c >= zz_min * (1 + WAVE_RISE):
                zz_state, zz_max, zz_max_i = 'up', c, i
        w = bars[max(0, i - 23):i + 1]
        v24 = sum(x['v'] for x in w)
        vavg_prev = sum(x['v'] for x in bars[max(0, i - 24):i]) / max(1, min(24, i)) if i else 0
        vr1 = b['v'] / vavg_prev if vavg_prev > 0 else 0
        v4 = sum(x['v'] for x in bars[max(0, i - 3):i + 1])
        vr4 = (v4 / 4) / vavg_prev if vavg_prev > 0 else 0
        ret = lambda n: c / bars[i - n]['c'] - 1 if i >= n and bars[i - n]['c'] else None
        r1, r4, r24 = ret(1), ret(4), ret(24)
        closes24 = [x['c'] for x in w]
        rng24 = max(closes24) / min(closes24) - 1
        hi6 = max(x['c'] for x in bars[max(0, i - 5):i + 1])
        mc = c * supply
        # rug detection (on the hour the crash lands)
        leg_peak = zz_max
        if (b['crash'] >= RUG_DROP and b['crash_from'] * supply >= RUG_MIN_MCAP
                and b['crash_from'] >= RUG_FROM_PEAK * max(leg_peak, b['crash_from'])):
            rug = {'i': i, 'pre': b['crash_from'], 'low': c, 'low_i': i, 'drop': b['crash']}
        if rug:
            if c < rug['low']:
                rug['low'], rug['low_i'] = c, i
            if c >= 0.5 * rug['pre']:
                rug = None  # recovered: no longer a post-rug token
        # phase
        hrs_low = i - zz_min_i
        if v24 < DEAD_VOL_24H and i >= 24:
            ph = 'DEAD'
        elif rug and i - rug['i'] < 6:
            ph = 'RUG_NOW'
        elif ((r1 is not None and r1 >= FOMO_RET_1H and vr1 >= FOMO_VR_1H) or
              (r4 is not None and r4 >= FOMO_RET_4H and vr4 >= FOMO_VR_4H)) and c >= 0.9 * hi6:
            ph = 'FOMO'
        elif rug:
            quiet = i - rug['low_i'] >= BASE_MIN_HOURS and rng24 <= BASE_MAX_RANGE
            ph = 'POST_RUG_ACCUM' if quiet else 'POST_RUG_DRIFT'
        elif zz_state == 'up':
            if c <= 0.8 * zz_max and i - zz_max_i >= 3:
                # long, tight range under the peak = high-level consolidation
                ph = ('CONSOLIDATING' if i - zz_max_i >= CONSOL_MIN_HOURS and rng24 <= CONSOL_MAX_RANGE
                      else 'COOLING')
            else:
                ph = 'RUNNING'
        else:
            if hrs_low < 6:
                ph = 'DUMPING'
            elif hrs_low < BASE_MIN_HOURS or rng24 > BASE_MAX_RANGE:
                ph = 'BOTTOMING'
            else:
                ph = 'BASE'
        wave = waves_done + 1 if zz_state == 'up' else waves_done
        flags = []
        if ph.startswith('RUG') or ph.startswith('POST_RUG'):
            flags.append('rug_severe' if rug and rug['drop'] >= RUG_SEVERE else 'crash')
        if mc and v24 / mc >= CHURN_TURNOVER:
            flags.append('churn')
        if r24 is not None and r24 >= BLOWOFF_RET24:
            flags.append('blowoff')
        if 1 - c / ath >= DEEP_DD:
            flags.append('deep')
        res.append({'t': b['t'], 'flags': flags, 'c': c, 'mc': mc, 'v24': v24, 'v1': b['v'], 'r1': r1, 'r4': r4, 'r24': r24,
                    'vr1': vr1, 'vr4': vr4, 'dd_ath': 1 - c / ath, 'ath_mc': ath * supply, 'rng24': rng24, 'phase': ph, 'wave': wave,
                    'leg': zz_state, 'leg_peak_mc': zz_max * supply, 'leg_low_mc': zz_min * supply,
                    'hrs_since_peak': i - zz_max_i, 'hrs_since_low': hrs_low, 'low_is_start': waves_done == 0 and zz_min_i == 0,
                    'rug': ({'drop': rug['drop'], 'hrs_ago': i - rug['i'], 'pre_mc': rug['pre'] * supply,
                             'low_mc': rug['low'] * supply, 'hrs_since_low': i - rug['low_i']} if rug else None)})
    return res


# ── phase names ──────────────────────────────────────────────────────────────
PHASES = {
    'FOMO': {'name': 'FOMO', 'vi': 'Đang FOMO', 'family': 'rising'},
    'RUNNING': {'name': 'Running', 'vi': 'Đang chạy sóng', 'family': 'rising'},
    'COOLING': {'name': 'Cooling off', 'vi': 'Sóng đang hạ nhiệt', 'family': 'pause'},
    'CONSOLIDATING': {'name': 'Holding below peak', 'vi': 'Đi ngang dưới đỉnh', 'family': 'pause'},
    'BASE': {'name': 'Basing', 'vi': 'Đã xả xong, đang tích luỹ', 'family': 'pause'},
    'DUMPING': {'name': 'Dumping', 'vi': 'Đang xả', 'family': 'falling'},
    'BOTTOMING': {'name': 'Finding a floor', 'vi': 'Đang dò đáy', 'family': 'falling'},
    'RUG_NOW': {'name': 'Rug', 'vi': 'Vừa sập / rug', 'family': 'falling'},
    'POST_RUG_DRIFT': {'name': 'Rugged, drifting', 'vi': 'Đã rug, đang trôi', 'family': 'falling'},
    'POST_RUG_ACCUM': {'name': 'Rugged, bought back', 'vi': 'Đã rug nhưng có người gom lại', 'family': 'falling'},
    'DEAD': {'name': 'Dead', 'vi': 'Đã chết', 'family': 'dead'},
}
CODES = list(PHASES)


def load_stats(path=None):
    """Backtest odds (phase_stats.json, written by backtest.py --stats-out)."""
    path = path or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'phase_stats.json')
    with open(path, encoding='utf-8') as fh:
        return json.load(fh)


# ── text formatting: same output as the JS module, character for character ──
def _js_round(x):
    """JavaScript Math.round (halves go up), not Python's banker's rounding."""
    return math.floor(x + 0.5)


def _to_fixed(x, digits):
    """JavaScript Number.prototype.toFixed on the exact binary value."""
    q = Decimal(x).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)
    return format(q, 'f')


def usd(v):
    if v is None or not math.isfinite(v):
        return 'N/A'
    a = abs(v)
    if a >= 1e9:
        s = _to_fixed(a / 1e9, 2) + 'B'
    elif a >= 1e6:
        s = _to_fixed(a / 1e6, 1 if a >= 1e7 else 2) + 'M'
    elif a >= 1e3:
        s = _to_fixed(a / 1e3, 0) + 'K'
    else:
        s = _to_fixed(a, 0)
    return ('-' if v < 0 else '') + '$' + s


def _pct(v):
    return f'{_js_round(v * 100)}%'


def _hrs(h):
    return f'{_js_round(h / 24)} days' if h >= 48 else '1 hour' if h == 1 else f'{h} hours'


def _ago(h):
    return 'this hour' if h == 0 else f'{_hrs(h)} ago'


def reason(r):
    """Plain sentence: the numbers that put the token in this phase."""
    from_peak = 1 - r['mc'] / r['leg_peak_mc']
    ph, w = r['phase'], r['wave']
    if ph == 'FOMO':
        if r['r1'] is not None and r['r1'] >= 0.2 and r['vr1'] >= 3:
            return f"Up {_pct(r['r1'])} in the last hour on {_to_fixed(r['vr1'], 1)}x its usual hourly volume, at its 6-hour high."
        return f"Up {_pct(r['r4'])} in 4 hours on {_to_fixed(r['vr4'], 1)}x its usual volume, at its 6-hour high."
    if ph == 'RUNNING':
        off = r['mc'] / r['leg_low_mc'] - 1
        if r['low_is_start']:
            frm = 'where the 30-day window starts' if r.get('capped') else 'its first trades'
        else:
            frm = f"the wave low of {usd(r['leg_low_mc'])}"
        top = f"{_pct(from_peak)} under the wave high of {usd(r['leg_peak_mc'])}" if from_peak > 0.02 else 'at the wave high'
        return f'Wave {w} is running: up {_pct(off)} from {frm}, {top}.' if off >= 0.05 else f'Wave {w} is still rising overall, {top}.'
    if ph == 'COOLING':
        return f"{_pct(from_peak)} under the wave {w} peak of {usd(r['leg_peak_mc'])}, set {_ago(r['hrs_since_peak'])}."
    if ph == 'CONSOLIDATING':
        return (f"{_pct(from_peak)} under the wave {w} peak of {usd(r['leg_peak_mc'])} for {_hrs(r['hrs_since_peak'])}, "
                f"inside a {_pct(r['rng24'])} range over the last 24 hours.")
    if ph == 'DUMPING':
        return f"Down {_pct(from_peak)} from the wave {w} peak of {usd(r['leg_peak_mc'])}, with a new low {_ago(r['hrs_since_low'])}."
    if ph == 'BOTTOMING':
        return (f"Wave {w} peaked at {usd(r['leg_peak_mc'])} and fell to {usd(r['leg_low_mc'])}. "
                f"No new low for {_hrs(r['hrs_since_low'])}; now {_pct(r['mc'] / r['leg_low_mc'] - 1)} off that low.")
    if ph == 'BASE':
        off = r['mc'] / r['leg_low_mc'] - 1
        return (f"Wave {w} peaked at {usd(r['leg_peak_mc'])} and fell to {usd(r['leg_low_mc'])}. "
                f"No new low for {_hrs(r['hrs_since_low'])}, inside a {_pct(r['rng24'])} range over 24 hours; "
                f"now {_pct(off)} off the low{' (a new wave starts at +100%)' if off >= 0.5 else ''}.")
    g = r['rug']
    if ph == 'RUG_NOW':
        return f"Fell {_pct(g['drop'])} within one hour from {usd(g['pre_mc'])}, {_ago(g['hrs_ago'])}."
    if ph == 'POST_RUG_ACCUM':
        return (f"Rugged {_pct(g['drop'])} {_ago(g['hrs_ago'])}. No new low for {_hrs(g['hrs_since_low'])}, "
                f"still under half the {usd(g['pre_mc'])} it fell from.")
    if ph == 'POST_RUG_DRIFT':
        return f"Rugged {_pct(g['drop'])} {_ago(g['hrs_ago'])} and still under half the {usd(g['pre_mc'])} it fell from."
    if ph == 'DEAD':
        return f"Only {usd(r['v24'])} traded in the last 24 hours."
    return ''


# ── odds, risk, alerts ───────────────────────────────────────────────────────
def odds_for(r, stats, min_hours=200):
    """Most specific backtest bucket with at least min_hours, plus the matching baseline."""
    ok = lambda o: bool(o) and o['hours'] >= min_hours
    big = r['mc'] >= 1e6
    base = stats['baseline']['mcap_1m'] if big else stats['baseline']['all']
    name = PHASES[r['phase']]['name']
    churn = stats['phase_churn'].get(r['phase'])
    if 'churn' in r['flags'] and ok(churn):
        return {'odds': churn, 'scope': f'{name} with 24h volume above market cap', 'baseline': stats['baseline']['all']}
    if r['phase'] == 'FOMO':
        w = stats['fomo_wave']['1' if r['wave'] <= 1 else '2+']
        if ok(w):
            scope = 'FOMO in a first wave' if r['wave'] <= 1 else 'FOMO in a second or later wave'
            return {'odds': w, 'scope': scope, 'baseline': stats['baseline']['all']}
    p = stats['phase'][r['phase']]
    if big and ok(p['mcap_1m']):
        return {'odds': p['mcap_1m'], 'scope': f'{name} at $1M+ market cap', 'baseline': base}
    return {'odds': p['all'], 'scope': name, 'baseline': stats['baseline']['all']}


def priority(r, odds, lp_pulled=False):
    """'high' / 'watch' / 'info' from how often this bucket halved within 24h."""
    if r['phase'] == 'RUG_NOW' or lp_pulled:
        return 'high'
    if r['phase'] == 'DEAD' or not odds:
        return 'info'
    h = odds['halved_24h']
    return 'high' if h >= 0.2 else 'watch' if h >= 0.12 else 'info'


def phase_changes(lab, closed_until):
    """Phase changes over closed hours, announced once the new phase holds two hours
    (FOMO and rugs at once). Returns [{'i', 'from', 'to'}]."""
    out = []
    shown = lab[0]['phase'] if lab else None
    for i in range(1, len(lab)):
        if lab[i]['t'] + 3600 > closed_until:
            break
        p = lab[i]['phase']
        if p == shown:
            continue
        if p in ('RUG_NOW', 'FOMO') or p == lab[i - 1]['phase']:
            out.append({'i': i, 'from': shown, 'to': p})
            shown = p
    return out


def lp_check(liq_items, candles):
    """LP check from /defi/v3/liquidity/history/token items (newest first) and 15m candles.
    Liquidity follows sqrt(price) in an AMM pool, so a gap means LP was pulled or added."""
    items = [x for x in (liq_items or []) if isinstance(x.get('liquidity_usd'), (int, float)) and math.isfinite(x['liquidity_usd'])]
    if len(items) < 30 or not candles:
        return None
    latest = items[0]
    target = latest['unix_time'] - 3600
    back = items[0]
    for x in items:
        if abs(x['unix_time'] - target) < abs(back['unix_time'] - target):
            back = x
    if latest['unix_time'] - back['unix_time'] < 2400:
        return None

    def price_at(ts):
        p = None
        for c in candles:
            if c[0] <= ts:
                p = c[4]
            else:
                break
        return p

    p0, p1 = price_at(back['unix_time']), price_at(latest['unix_time'])
    if not p0 or not p1 or not back['liquidity_usd']:
        return None
    ratio = (latest['liquidity_usd'] / back['liquidity_usd']) / math.sqrt(p1 / p0)
    return {'ratio': _js_round(ratio * 1000) / 1000, 'liq_now': latest['liquidity_usd'], 'liq_before': back['liquidity_usd'],
            'minutes': _js_round((latest['unix_time'] - back['unix_time']) / 60),
            'status': 'pulled' if ratio <= 0.8 else 'added' if ratio >= 1.2 else 'normal'}


def label_token(candles, supply, start_ts, stats, now=None, tested=True, capped=False, liquidity=None):
    """One call for a token. Returns {'now': current tag, 'hours': every hour, 'alerts': phase changes}.

    candles   15m [unix_time, o, h, l, c, v_usd], oldest first (Birdeye /defi/v3/ohlcv)
    supply    market cap / price
    start_ts  where wave counting starts (launch, or now - 30 days for old tokens)
    stats     load_stats()
    now       unix seconds; hours ending after it are not closed (default: current time)
    tested    False for tokens older than 90 days: no odds, no 'deep' flag
    capped    True when start_ts cuts off the token's real start
    liquidity /defi/v3/liquidity/history/token items, for the LP check
    """
    now = int(time.time()) if now is None else now
    bars = hourly(candles, start_ts)
    if len(bars) < 3:
        return None
    lab = classify(bars, supply)
    for x in lab:
        x['capped'] = capped
        if not tested:
            x['flags'] = [f for f in x['flags'] if f != 'deep']
    r = lab[-1]
    lp = lp_check(liquidity, candles) if liquidity else None
    o = odds_for(r, stats) if tested else None
    s = len(lab) - 1
    while s > 0 and lab[s - 1]['phase'] == r['phase']:
        s -= 1
    closed_until = now // 3600 * 3600
    alerts = []
    for ch in phase_changes(lab, closed_until):
        x = lab[ch['i']]
        xo = odds_for(x, stats) if tested else None
        alerts.append({'t': x['t'] + 3600, 'from': ch['from'], 'to': ch['to'], 'wave': x['wave'], 'mc': x['mc'], 'flags': x['flags'],
                       'reason': reason(x), 'odds': xo, 'risk': priority(x, xo['odds'] if xo else None)})
    cur = dict(r, name=PHASES[r['phase']]['name'], vi=PHASES[r['phase']]['vi'], family=PHASES[r['phase']]['family'],
               since=lab[s]['t'], reason=reason(r), odds=o, lp=lp,
               risk=priority(r, o['odds'] if o else None, lp_pulled=bool(lp and lp['status'] == 'pulled')))
    return {'now': cur, 'hours': lab, 'alerts': alerts}
