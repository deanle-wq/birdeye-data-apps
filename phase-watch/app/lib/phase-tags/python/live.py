"""Tag a token live: read what label_token() needs from Birdeye, then label it.

Same reads and windows as the package's example_live.py. Mirrors js/live.mjs.
"""
import time

from birdeye import BirdeyeError, candles_15m, creation_info, liquidity_history, market_data
from inputs import DEFAULTS, parse_address, parse_chain
from phase_tags import label_token, load_stats

HISTORY_DAYS = 30          # candles read per token; also the fallback age when creation time is unknown
TESTED_AGE_DAYS = 90       # the rules were backtested on tokens up to 90 days old
LP_WINDOW_SECONDS = 3900   # ~65 minutes of liquidity points for the LP check

_STATS = None


def stats():
    global _STATS
    if _STATS is None:
        _STATS = load_stats()
    return _STATS


class NotEnoughHistory(RuntimeError):
    status = 422


def _optional(fn, *args):
    """A read the tagger can do without; rate limits and a missing key still stop the run."""
    try:
        return fn(*args)
    except BirdeyeError as e:
        if e.status in (429, 503):
            raise
        return None


def tag_token(address, chain=None, now=None):
    """Tag one token from live Birdeye data. Four reads: market data, creation info, 15m candles, liquidity.

    Returns {'address', 'chain', 'created', 'created_known', 'start_ts', 'supply', 'candles', 'tested', 'capped',
    'result'}; `result` is label_token()'s output ({'now', 'hours', 'alerts'}).
    Raises InputError for a bad address or chain, BirdeyeError for API errors or a token Birdeye cannot price,
    NotEnoughHistory when there are under 3 hours of trades.
    """
    chain = parse_chain(DEFAULTS['chain'] if chain is None else chain)
    address = parse_address(address, chain)
    now = int(time.time()) if now is None else now
    market = market_data(address, chain) or {}
    if not (market.get('price') or 0) > 0 or not (market.get('market_cap') or 0) > 0:
        raise BirdeyeError(f'Birdeye has no price or market cap for this token on {chain}.', 404)
    supply = market['market_cap'] / market['price']
    # Unknown creation time (or no creation info on this chain): treat the token as 30 days old, as the package does.
    info = _optional(creation_info, address, chain) or {}
    created = info.get('blockUnixTime') or now - HISTORY_DAYS * 86400
    start = max(created, now - HISTORY_DAYS * 86400)
    candles = candles_15m(address, chain, start, now)
    if not candles:
        raise NotEnoughHistory(f'No trades on {chain} in the last {HISTORY_DAYS} days.')
    # The LP check is optional: without liquidity points it reads N/A.
    liquidity = _optional(liquidity_history, address, chain, now - LP_WINDOW_SECONDS, now)
    tested = now - created <= TESTED_AGE_DAYS * 86400
    capped = start > created
    result = label_token(candles, supply, start, stats(), now=now, tested=tested, capped=capped, liquidity=liquidity)
    if not result:
        raise NotEnoughHistory('Not enough trading history (under 3 hours).')
    return {'address': address, 'chain': chain, 'created': created, 'created_known': bool(info.get('blockUnixTime')),
            'start_ts': start, 'supply': supply, 'candles': len(candles), 'tested': tested, 'capped': capped, 'result': result}
