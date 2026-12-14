"""Inputs for the live tagger: token addresses, chain, alert window, or a preset from ../presets/.

Everything is validated here, before any Birdeye call. Mirrors js/inputs.mjs.
"""
import json
import math
import os
import re

PRESET_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'presets')

# Chains Birdeye serves, by address family. The rules were backtested on Solana pump.fun tokens only.
CHAINS = {
    'solana': 'solana',
    'ethereum': 'evm', 'bsc': 'evm', 'base': 'evm', 'arbitrum': 'evm', 'optimism': 'evm', 'polygon': 'evm', 'avalanche': 'evm',
}
DEFAULTS = {'chain': 'solana', 'alert_hours': 48}
MAX_TOKENS = 25
MAX_ALERT_HOURS = 720  # the candle window is 30 days

SOLANA = re.compile(r'^[1-9A-HJ-NP-Za-km-z]{32,44}$')
EVM = re.compile(r'^0x[0-9a-fA-F]{40}$')


class InputError(ValueError):
    status = 400


def _shown(v):
    s = str(v)
    return s[:57] + '...' if len(s) > 60 else s


def parse_chain(chain=None):
    c = str(DEFAULTS['chain'] if chain is None else chain).strip().lower()
    if c not in CHAINS:
        raise InputError(f'Unknown chain "{_shown(chain)}". Use one of: {", ".join(CHAINS)}.')
    return c


def parse_address(address, chain='solana'):
    a = str(address or '').strip()
    if not a:
        raise InputError('Token address is empty.')
    evm = CHAINS.get(chain) == 'evm'
    if not (EVM if evm else SOLANA).match(a):
        kind = 'Solana' if chain == 'solana' else 'EVM (0x...)'
        raise InputError(f'"{_shown(a)}" is not a valid {kind} token address.')
    return a.lower() if evm else a


def parse_alert_hours(value=None):
    value = DEFAULTS['alert_hours'] if value is None else value
    try:
        n = float(value)
    except (TypeError, ValueError):
        n = -1.0
    if not math.isfinite(n) or n != int(n) or not 1 <= n <= MAX_ALERT_HOURS:
        raise InputError(f'Alert window must be a whole number of hours from 1 to {MAX_ALERT_HOURS}.')
    return int(n)


def list_presets():
    with open(os.path.join(PRESET_DIR, 'index.json'), encoding='utf-8') as fh:
        return json.load(fh)


def load_preset(preset_id=None):
    index = list_presets()
    key = index['default'] if preset_id is None else preset_id
    if key not in index['presets']:
        raise InputError(f'Unknown preset "{_shown(key)}". Presets: {", ".join(index["presets"])}.')
    with open(os.path.join(PRESET_DIR, f'{key}.json'), encoding='utf-8') as fh:
        return json.load(fh)


def resolve_inputs(addresses=(), chain=None, preset=None, alert_hours=None):
    """Resolve what to tag. Addresses given directly win over the preset's tokens.

    Returns {'preset': id or None, 'chain': str, 'alert_hours': int, 'tokens': [{'address', 'label'}]}.
    """
    addresses = list(addresses or [])
    p = load_preset(preset) if preset is not None or not addresses else None
    c = parse_chain(chain if chain is not None else (p['inputs']['chain'] if p else None))
    raw = [{'address': a, 'label': None} for a in addresses] if addresses else \
        [{'address': t['address'], 'label': t.get('label')} for t in p['inputs']['tokens']]
    if len(raw) > MAX_TOKENS:
        raise InputError(f'Too many tokens ({len(raw)}). Tag at most {MAX_TOKENS} per run.')
    seen, tokens = set(), []
    for t in raw:
        address = parse_address(t['address'], c)
        if address in seen:
            continue
        seen.add(address)
        tokens.append({'address': address, 'label': t['label']})
    hours = alert_hours if alert_hours is not None else (p['inputs'].get('alert_hours') if p else None)
    return {'preset': p['id'] if p else None, 'chain': c, 'alert_hours': parse_alert_hours(hours), 'tokens': tokens}
