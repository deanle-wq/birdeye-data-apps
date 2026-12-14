"""The only place in the Python half of this library that calls the Birdeye Data API.

The key comes from the BIRDEYE_API_KEY environment variable. Standard library only. Mirrors js/birdeye.mjs.
"""
import json
import os
import socket
import time
import urllib.error
import urllib.parse
import urllib.request

API_BASE = 'https://public-api.birdeye.so'
TIMEOUT_S = 30
RETRIES = 4


class BirdeyeError(RuntimeError):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


def has_key():
    return bool(os.environ.get('BIRDEYE_API_KEY'))


def birdeye(path, params=None, chain='solana'):
    """GET a Birdeye endpoint and return its `data`. Sends x-chain; retries 429, 5xx and timeouts."""
    if not has_key():
        raise BirdeyeError('BIRDEYE_API_KEY is not set. Put it in app/.env or export it.', 503)
    query = urllib.parse.urlencode({k: v for k, v in (params or {}).items() if v not in (None, '')})
    req = urllib.request.Request(f'{API_BASE}{path}?{query}', headers={
        'X-API-KEY': os.environ['BIRDEYE_API_KEY'], 'x-chain': chain, 'accept': 'application/json'})
    last = None
    for attempt in range(RETRIES):
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
                status, raw, retry_after = r.status, r.read(), None
        except urllib.error.HTTPError as e:
            status, raw, retry_after = e.code, e.read(), e.headers.get('retry-after')
        except (urllib.error.URLError, socket.timeout, TimeoutError) as e:
            timed_out = isinstance(e, (socket.timeout, TimeoutError)) or isinstance(getattr(e, 'reason', None), socket.timeout)
            last = BirdeyeError(f'Birdeye {path} did not answer in time.' if timed_out else f'Could not reach Birdeye ({path}).', 504)
            time.sleep(0.5 * 2 ** attempt)
            continue
        if status == 429:
            last = BirdeyeError('Birdeye rate limit reached. Try again in a few seconds.', 429)
            try:
                wait = float(retry_after)
            except (TypeError, ValueError):
                wait = 0.6 * 2 ** attempt
            time.sleep(min(wait, 5.0))
            continue
        if status >= 500 and attempt < RETRIES - 1:
            last = BirdeyeError(f'Birdeye {path} failed (HTTP {status}).', 502)
            time.sleep(0.5 * 2 ** attempt)
            continue
        try:
            body = json.loads(raw or b'{}')
        except ValueError:
            body = {}
        if status in (401, 403):
            raise BirdeyeError("Birdeye rejected the API key, or the key's plan does not include this endpoint.", 502)
        if status >= 400 or body.get('success') is False:
            detail = f": {body['message']}" if body.get('message') else f' (HTTP {status})'
            raise BirdeyeError(f'Birdeye {path} failed{detail}', 502 if status >= 500 else 400)
        data = body.get('data')
        return {} if data is None else data
    raise last


# The four reads the live tagger needs, one function per endpoint.

def market_data(address, chain):
    """Price and market cap (supply = market_cap / price)."""
    return birdeye('/defi/v3/token/market-data', {'address': address}, chain)


def creation_info(address, chain):
    """Creation time (`blockUnixTime`), used for the token's age and where wave counting starts."""
    return birdeye('/defi/token_creation_info', {'address': address}, chain)


def candles_15m(address, chain, time_from, time_to):
    """15-minute candles as [unix_time, o, h, l, c, v_usd], oldest first."""
    d = birdeye('/defi/v3/ohlcv', {'address': address, 'type': '15m', 'time_from': time_from, 'time_to': time_to,
                                   'count_limit': 5000}, chain)
    return [[c['unix_time'], c['o'], c['h'], c['l'], c['c'], c.get('v_usd') or 0] for c in d.get('items') or []]


def liquidity_history(address, chain, time_from, time_to):
    """One-minute liquidity points, newest first (for the LP check)."""
    return birdeye('/defi/v3/liquidity/history/token', {'address': address, 'time_from': time_from, 'time_to': time_to},
                   chain).get('items')
