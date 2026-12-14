"""python3 -m unittest -v test_phase_tags   (run from this folder, standard library only)"""
import csv
import json
import os
import unittest

from phase_tags import classify, hourly, label_token, load_stats, lp_check, odds_for, phase_changes, priority, reason

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '..', 'testdata')
STATS = load_stats()
EXPECTED = json.load(open(os.path.join(DATA, 'expected_outputs.json'), encoding='utf-8'))
FIXTURES = {}
for name in sorted(os.listdir(os.path.join(DATA, 'fixtures'))):
    fx = json.load(open(os.path.join(DATA, 'fixtures', name), encoding='utf-8'))
    FIXTURES[fx['symbol']] = fx


class TestVectors(unittest.TestCase):
    def test_classifier_matches_test_vectors(self):
        tokens = {}
        with open(os.path.join(DATA, 'test_vectors.csv'), newline='') as fh:
            for r in csv.DictReader(fh):
                tokens.setdefault(r['symbol'], []).append(r)
        for sym, rows in tokens.items():
            bars = [{'t': int(r['hour_ts']), 'o': float(r['open']), 'h': float(r['high']), 'l': float(r['low']),
                     'c': float(r['close']), 'v': float(r['volume_usd']), 'crash': float(r['crash_1h']),
                     'crash_from': float(r['crash_from_price'])} for r in rows]
            for r, x in zip(rows, classify(bars, float(rows[0]['supply']))):
                self.assertEqual((x['phase'], str(x['wave']), '|'.join(x['flags'])),
                                 (r['expected_phase'], r['expected_wave'], r['expected_flags']), f"{sym} {r['hour_utc']}")


class TestFullPipeline(unittest.TestCase):
    def test_raw_15m_candles_to_tags(self):
        for sym, fx in FIXTURES.items():
            lab = classify(hourly(fx['candles'], fx['start']), fx['supply'])
            self.assertEqual([[r['phase'], r['wave'], r['flags']] for r in lab], fx['python_labels'], sym)

    def test_reason_odds_risk_match_the_js_module(self):
        for sym, fx in FIXTURES.items():
            lab = classify(hourly(fx['candles'], fx['start']), fx['supply'])
            for r, e in zip(lab, EXPECTED[sym]['hours']):
                r['capped'] = False
                o = odds_for(r, STATS)
                self.assertEqual(r['t'], e['t'])
                self.assertEqual(reason(r), e['reason'], f"{sym} {r['t']}")
                self.assertEqual(o['scope'], e['odds_scope'], f"{sym} {r['t']}")
                self.assertEqual(priority(r, o['odds']), e['risk'], f"{sym} {r['t']}")

    def test_label_token_alerts_and_current_tag(self):
        for sym, fx in FIXTURES.items():
            exp = EXPECTED[sym]
            out = label_token(fx['candles'], fx['supply'], fx['start'], STATS, now=exp['now'])
            got = [{'t': a['t'], 'from': a['from'], 'to': a['to'], 'wave': a['wave'], 'reason': a['reason'],
                    'odds_scope': a['odds']['scope'] if a['odds'] else None, 'risk': a['risk']} for a in out['alerts']]
            self.assertEqual(got, exp['alerts'], sym)
            n = out['now']
            self.assertEqual({'phase': n['phase'], 'wave': n['wave'], 'flags': n['flags'], 'reason': n['reason'],
                              'odds_scope': n['odds']['scope'], 'risk': n['risk'], 'since': n['since']}, exp['current'], sym)


class TestAlertRules(unittest.TestCase):
    def mk(self, phases):
        return [{'t': i * 3600, 'phase': p} for i, p in enumerate(phases)]

    def test_debounce(self):
        far = 10 ** 9
        to = lambda phases, until=far: [c['to'] for c in phase_changes(self.mk(phases), until)]
        self.assertEqual(to(['RUNNING', 'COOLING', 'RUNNING', 'RUNNING']), [])            # one-hour blip
        self.assertEqual(to(['RUNNING', 'COOLING', 'COOLING']), ['COOLING'])              # held two hours
        self.assertEqual(to(['RUNNING', 'FOMO', 'RUNNING', 'RUNNING']), ['FOMO', 'RUNNING'])
        self.assertEqual(to(['COOLING', 'RUG_NOW']), ['RUG_NOW'])                         # rugs at once
        self.assertEqual(to(['RUNNING', 'FOMO'], until=3600), [])                         # open hour never alerts

    def test_untested_tokens_get_no_odds_and_no_deep_flag(self):
        fx = FIXTURES['BLOB']
        out = label_token(fx['candles'], fx['supply'], fx['start'], STATS, now=EXPECTED['BLOB']['now'], tested=False)
        self.assertIsNone(out['now']['odds'])
        self.assertFalse(any('deep' in r['flags'] for r in out['hours']))

    def test_lp_check(self):
        candles = [[1000 + 900 * k, 1, 1, 1, 1.0, 0] for k in range(8)]
        liq = lambda first, last: [{'unix_time': 1000 + 6000 - 60 * k, 'liquidity_usd': first if k == 0 else last} for k in range(70)]
        self.assertEqual(lp_check(liq(100.0, 100.0), candles)['status'], 'normal')
        self.assertEqual(lp_check(liq(50.0, 100.0), candles)['status'], 'pulled')   # liquidity halved, price flat
        self.assertEqual(lp_check(liq(150.0, 100.0), candles)['status'], 'added')
        self.assertIsNone(lp_check(liq(100.0, 100.0)[:10], candles))                 # too few points


if __name__ == '__main__':
    unittest.main()
