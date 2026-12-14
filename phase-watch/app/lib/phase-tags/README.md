# Phase Tags · library

Python and JavaScript modules that label where a token is in its cycle, hour by hour. Part of the Phase Watch app, which imports it as is: [`../../../README.md`](../../../README.md).

## Run

```bash
cp .env.example .env              # BIRDEYE_API_KEY=...
node js/cli.mjs                   # tags the tokens of the default preset
node js/cli.mjs --preset trending-sample
node js/cli.mjs <address> [<address> ...] --chain solana --alert-hours 48
python3 python/cli.py <address>   # same output from the Python half
node js/cli.mjs --list-presets
node js/cli.mjs <address> --json  # current tag + recent phase changes as JSON
npm test                          # JS + Python; live tests are skipped without a key
```

No install step: Node 18+ and Python 3.8+ with their standard libraries only. Exit codes: 0 every token tagged, 1 at least one token failed (its line says why), 2 bad input or no key.

## Use it from code

Offline, on candles you already have (no API call):

```js
import { labelToken } from "./js/phase_tags.mjs";
const out = labelToken({ candles, supply, startTs, stats, tested, capped, liquidity });
```

```python
from phase_tags import label_token, load_stats   # with python/ on sys.path
out = label_token(candles, supply, start_ts, load_stats(), tested=True, capped=False, liquidity=None)
```

- `candles`: 15-minute `[unix_time, o, h, l, c, v_usd]`, oldest first (Birdeye `/defi/v3/ohlcv`).
- `supply`: market cap ÷ price.
- `startTs` / `start_ts`: where wave counting starts: `max(creation time, now − 30 days)`.
- `stats`: `phase_stats.json` (backtest odds).
- `tested`: false for tokens older than 90 days (no odds, no `deep` flag). `capped`: true when `startTs` cuts off the token's real start.
- `liquidity`: optional `/defi/v3/liquidity/history/token` items, for the LP check.

Live, from a token address (four Birdeye reads, through `js/birdeye.mjs` / `python/birdeye.py`):

```js
import { tagToken } from "./js/live.mjs";
const { result } = await tagToken("4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump", { chain: "solana" });
```

```python
from live import tag_token   # with python/ on sys.path
result = tag_token("4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump", chain="solana")["result"]
```

The result has three parts:

| Field | Content |
|---|---|
| `now` | Current tag: `phase`, `name`, `family`, `wave`, `flags`, `reason`, `odds` (scope, halved_24h, doubled_72h, dead_72h, baseline), `risk` (`high` / `watch` / `info`), `since`, `lp`, and the numbers behind the phase (mc, v24, r1/r4/r24, wave peak and low…) |
| `hours` | One row per hour: `t`, `phase`, `wave`, `flags` and the numbers behind them |
| `alerts` | Phase changes over closed hours, debounced (a new phase must hold two hours; FOMO and rugs fire at once): `t`, `from`, `to`, `wave`, `mc`, `flags`, `reason`, `odds`, `risk` |

Single functions are exported too: `hourly`, `classify`, `reason`, `oddsFor` / `odds_for`, `priority`, `phaseChanges` / `phase_changes`, `lpCheck` / `lp_check`, `PHASES`, `usd`.

## Files

| Path | Role |
|---|---|
| `js/phase_tags.mjs`, `python/phase_tags.py` | The rules (unchanged from the package; both give identical output) |
| `js/birdeye.mjs`, `python/birdeye.py` | The only Birdeye callers: key from env, `x-chain`, retry on 429, readable errors |
| `js/inputs.mjs`, `python/inputs.py` | Addresses, chain, alert window, presets; validated before any call |
| `js/live.mjs`, `python/live.py` | Address → four reads → `labelToken` |
| `js/cli.mjs`, `python/cli.py` | The demo: prints tags for addresses or a preset |
| `presets/*.json` | Sample token lists |
| `phase_stats.json` | Backtest odds per phase, flag and market-cap group |
| `testdata/` | 1,457 labelled hours, raw candles of three tokens, expected outputs |
| `js/phase_tags.test.mjs`, `python/test_phase_tags.py`, `python/check_vectors.py` | The package's offline tests |
| `js/make_expected.mjs` | Rebuilds `testdata/expected_outputs.json` after a deliberate rule change |
| `tests/` | Live smoke test per preset and bad-input tests, both languages |
