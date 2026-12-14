"""python3 -m unittest discover -s tests   (from app/)

One live smoke test per preset, live inputs that were never presets, and bad-input tests.
Live checks need BIRDEYE_API_KEY and are skipped without it; the input checks run offline.
"""
import os
import sys
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'python'))

from birdeye import BirdeyeError  # noqa: E402
from cli import format_tag  # noqa: E402
from inputs import MAX_TOKENS, InputError, list_presets, load_preset, resolve_inputs  # noqa: E402
from live import tag_token  # noqa: E402
from phase_tags import CODES  # noqa: E402

HAS_KEY = bool(os.environ.get('BIRDEYE_API_KEY'))
MIHAO = '4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump'


@unittest.skipUnless(HAS_KEY, 'BIRDEYE_API_KEY not set')
class TestPresetsLive(unittest.TestCase):
    def test_every_preset_token_gets_a_phase_wave_reason_and_risk(self):
        for pid in list_presets()['presets']:
            inp = resolve_inputs(preset=pid)
            now = int(time.time())
            for token in inp['tokens']:
                with self.subTest(preset=pid, token=token['label'] or token['address']):
                    tag = tag_token(token['address'], chain=inp['chain'], now=now)
                    n = tag['result']['now']
                    self.assertIn(n['phase'], CODES)
                    self.assertGreaterEqual(n['wave'], 0)
                    self.assertGreater(len(n['reason']), 10)
                    self.assertIn(n['risk'], ('high', 'watch', 'info'))
                    self.assertLessEqual(n['since'], now)
                    self.assertEqual(bool(n['odds']), tag['tested'])
                    self.assertGreaterEqual(len(tag['result']['hours']), 3)
                    self.assertRegex(format_tag(token, tag, inp['alert_hours'], now), r'Phase changes, last \d+ hours:')


@unittest.skipUnless(HAS_KEY, 'BIRDEYE_API_KEY not set')
class TestNewInputsLive(unittest.TestCase):
    def test_large_old_token_has_no_odds(self):
        tag = tag_token('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
        self.assertIn(tag['result']['now']['phase'], CODES)
        self.assertFalse(tag['tested'])
        self.assertIsNone(tag['result']['now']['odds'])

    def test_address_with_no_market_is_a_readable_404(self):
        with self.assertRaises(BirdeyeError) as cm:
            tag_token('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin')
        self.assertEqual(cm.exception.status, 404)
        self.assertIn('no price or market cap', str(cm.exception))


class TestInputs(unittest.TestCase):
    def test_bad_addresses_and_chains_are_refused_before_any_call(self):
        bad = [('', 'solana'), ('abc', 'solana'), ('<b>', 'solana'), ('x' * 60, 'solana'),
               ('0x940181a94A35A4569E4529A3CDfB74e38FD98631', 'solana'), (MIHAO, 'base'), ('0x1234', 'bsc')]
        for address, chain in bad:
            with self.subTest(address=address, chain=chain), self.assertRaises(InputError):
                tag_token(address, chain=chain)
        with self.assertRaisesRegex(InputError, 'Unknown chain'):
            tag_token(MIHAO, chain='tron')

    def test_addresses_win_duplicates_drop_limits_hold(self):
        self.assertEqual(resolve_inputs([MIHAO, MIHAO], alert_hours='24'),
                         {'preset': None, 'chain': 'solana', 'alert_hours': 24, 'tokens': [{'address': MIHAO, 'label': None}]})
        self.assertEqual(resolve_inputs()['preset'], list_presets()['default'])
        self.assertEqual(resolve_inputs(['0x940181A94A35A4569E4529A3CDFB74E38FD98631'], chain='BASE')['tokens'][0]['address'],
                         '0x940181a94a35a4569e4529a3cdfb74e38fd98631')
        with self.assertRaisesRegex(InputError, 'Unknown preset'):
            load_preset('nope')
        for h in (0, 721, 1.5, 'x', ''):
            with self.subTest(hours=h), self.assertRaisesRegex(InputError, 'Alert window'):
                resolve_inputs(alert_hours=h)
        with self.assertRaisesRegex(InputError, 'Too many tokens'):
            resolve_inputs([MIHAO] * (MAX_TOKENS + 1))

    def test_missing_key_is_a_clear_503(self):
        saved = os.environ.pop('BIRDEYE_API_KEY', None)
        try:
            with self.assertRaises(BirdeyeError) as cm:
                tag_token(MIHAO)
            self.assertEqual(cm.exception.status, 503)
            self.assertIn('BIRDEYE_API_KEY is not set', str(cm.exception))
        finally:
            if saved:
                os.environ['BIRDEYE_API_KEY'] = saved


if __name__ == '__main__':
    unittest.main()
