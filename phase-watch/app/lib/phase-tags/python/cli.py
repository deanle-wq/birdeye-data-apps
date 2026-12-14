"""Print the phase tag of each token, live from Birdeye, plus its recent phase changes.

    python3 python/cli.py                                   # default preset
    python3 python/cli.py --preset trending-sample
    python3 python/cli.py <address> [<address> ...] [--chain solana] [--alert-hours 48] [--json]
    python3 python/cli.py --list-presets

Reads BIRDEYE_API_KEY from the environment or app/.env. Same output as js/cli.mjs.
"""
import json
import os
import re
import sys
import time
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from birdeye import has_key  # noqa: E402
from inputs import InputError, list_presets, load_preset, resolve_inputs  # noqa: E402
from live import HISTORY_DAYS, TESTED_AGE_DAYS, tag_token  # noqa: E402
from phase_tags import PHASES, _pct as pct, _to_fixed  # noqa: E402  (JS rounding, so both CLIs print the same)

USAGE = """Usage:
  python3 python/cli.py [address ...] [--chain solana] [--preset <id>] [--alert-hours 48] [--json]
  python3 python/cli.py --list-presets
With no address, the tokens of the preset (default: the first preset) are tagged."""


def load_dotenv(path=os.path.join(HERE, '..', '.env')):
    if not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as fh:
        for line in fh:
            m = re.match(r'^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$', line)
            if m and not os.environ.get(m.group(1)):
                os.environ[m.group(1)] = re.sub(r'^([\'"])(.*)\1$', r'\2', m.group(2))


def parse_args(argv):
    out = {'addresses': [], 'json': False, 'help': False, 'list_presets': False,
           'chain': None, 'preset': None, 'alert_hours': None}
    flags = {'--chain': 'chain', '--preset': 'preset', '--alert-hours': 'alert_hours'}
    i = 0
    while i < len(argv):
        arg, value = argv[i], None
        if arg.startswith('--') and '=' in arg:
            arg, value = arg.split('=', 1)
        if arg == '--json':
            out['json'] = True
        elif arg in ('--help', '-h'):
            out['help'] = True
        elif arg == '--list-presets':
            out['list_presets'] = True
        elif arg in flags:
            if value is None:
                i += 1
                if i >= len(argv):
                    raise InputError(f'{arg} needs a value.')
                value = argv[i]
            out[flags[arg]] = value
        elif arg.startswith('--'):
            raise InputError(f'Unknown option {arg}.')
        else:
            out['addresses'] += [s.strip() for s in arg.split(',') if s.strip()]
        i += 1
    return out


def utc(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime('%d %b %H:%M UTC')


RISK = {'high': 'High risk', 'watch': 'Elevated', 'info': 'Normal'}


def title(t):
    return f"{t['label']} ({t['address'][:6]}…)" if t.get('label') else f"{t['address'][:6]}…"


def recent_alerts(tag, alert_hours, now):
    return [a for a in tag['result']['alerts'] if a['t'] >= now - alert_hours * 3600]


def format_tag(token, tag, alert_hours, now):
    """The text block for one tagged token (same lines as the package's example_live)."""
    n = tag['result']['now']
    lines = [f"{title(token)}  {n['name']} · wave {n['wave']}  ·  {RISK[n['risk']]}  ·  in this phase since {utc(n['since'])}",
             n['reason']]
    if n['odds']:
        o, b = n['odds']['odds'], n['odds']['baseline']
        lines.append(f"Past tokens ({n['odds']['scope']}, {o['hours']:,} hours): halved within 24h {pct(o['halved_24h'])} (all {pct(b['halved_24h'])}) · "
                     f"doubled within 72h {pct(o['doubled_72h'])} ({pct(b['doubled_72h'])}) · dead within 72h {pct(o['dead_72h'])} ({pct(b['dead_72h'])})")
    else:
        lines.append(f'Older than {TESTED_AGE_DAYS} days: label from the last {HISTORY_DAYS} days, no backtest odds.')
    lp = n['lp']
    lines.append(f"Flags: {', '.join(n['flags']) or 'none'}  ·  LP check: " + (f"{lp['status']} ({_to_fixed(lp['ratio'], 2)})" if lp else 'N/A'))
    lines += ['', f'Phase changes, last {alert_hours} hours:']
    recent = recent_alerts(tag, alert_hours, now)
    for a in reversed(recent):
        lines.append(f"  {utc(a['t'])}  {PHASES[a['from']]['name']} → {PHASES[a['to']]['name']} (wave {a['wave']})  [{RISK[a['risk']]}]  {a['reason']}")
    if not recent:
        lines.append('  none')
    return '\n'.join(lines)


def main(argv):
    load_dotenv()
    try:
        args = parse_args(argv)
        if args['help']:
            print(USAGE)
            return 0
        if args['list_presets']:
            for pid in list_presets()['presets']:
                p = load_preset(pid)
                print(f"{pid:<18} {p['inputs']['chain']:<8} {p['label']}")
            return 0
        inputs = resolve_inputs(args['addresses'], args['chain'], args['preset'], args['alert_hours'])
    except InputError as e:
        print(f'{e}\n\n{USAGE}', file=sys.stderr)
        return 2
    if not has_key():
        print('BIRDEYE_API_KEY is not set. Put it in app/.env or export it.', file=sys.stderr)
        return 2
    now = int(time.time())
    chain, alert_hours, tokens, preset = inputs['chain'], inputs['alert_hours'], inputs['tokens'], inputs['preset']
    if not args['json']:
        print(f"Phase tags · {f'preset {preset} · ' if preset else ''}{chain} · {len(tokens)} token{'' if len(tokens) == 1 else 's'} · {utc(now)}\n")
    rows, failed = [], 0
    for token in tokens:
        try:
            tag = tag_token(token['address'], chain=chain, now=now)
            if args['json']:
                rows.append({'address': token['address'], 'label': token['label'], 'chain': chain, 'ok': True,
                             'created': tag['created'], 'created_known': tag['created_known'], 'tested': tag['tested'],
                             'capped': tag['capped'], 'candles': tag['candles'], 'now': tag['result']['now'],
                             'alerts': recent_alerts(tag, alert_hours, now)})
            else:
                print(format_tag(token, tag, alert_hours, now) + '\n')
        except Exception as e:  # one bad token must not stop the others
            failed += 1
            if args['json']:
                rows.append({'address': token['address'], 'label': token['label'], 'chain': chain, 'ok': False, 'error': str(e)})
            else:
                print(f'{title(token)}  error: {e}\n')
    if args['json']:
        print(json.dumps(rows, indent=2, ensure_ascii=False, default=str))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
