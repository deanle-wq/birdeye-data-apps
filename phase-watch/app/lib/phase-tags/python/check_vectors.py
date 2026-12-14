"""Check a classifier against ../testdata/test_vectors.csv (steps 2-7 of ../TAG_SPEC.md).

  python3 python/check_vectors.py     # checks phase_tags.classify

To check another implementation, swap `classify` for yours: it takes the hourly
bars of one token (oldest first) plus supply, and returns one row per bar with
'phase', 'wave' and 'flags'.
"""
import csv, os, sys
from collections import OrderedDict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from phase_tags import classify

here = os.path.dirname(os.path.abspath(__file__))
tokens = OrderedDict()
with open(os.path.join(here, '..', 'testdata', 'test_vectors.csv'), newline='') as fh:
    for r in csv.DictReader(fh):
        tokens.setdefault(r['symbol'], []).append(r)

total = bad = 0
for sym, rows in tokens.items():
    rows.sort(key=lambda r: int(r['hour_ts']))
    bars = [{'t': int(r['hour_ts']), 'o': float(r['open']), 'h': float(r['high']), 'l': float(r['low']),
             'c': float(r['close']), 'v': float(r['volume_usd']), 'crash': float(r['crash_1h']),
             'crash_from': float(r['crash_from_price'])} for r in rows]
    out = classify(bars, float(rows[0]['supply']))
    for r, x in zip(rows, out):
        total += 1
        got = (x['phase'], str(x['wave']), '|'.join(x['flags']))
        want = (r['expected_phase'], r['expected_wave'], r['expected_flags'])
        if got != want:
            bad += 1
            if bad <= 10:
                print(f"{sym} {r['hour_utc']}: got {got}, want {want}")
print(f"{total - bad}/{total} hours match")
sys.exit(1 if bad else 0)
