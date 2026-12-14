# What you can change in Token Investigation

## Ask your AI tool

- Make my token the default, so that the page opens on it: (address).
- Check the first 50 buyers instead of the first 5 minutes.
- Rank the top traders by realized profit over 7 days.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?tab=profile&preset=spacex`. Put `?tab=<tab>` in front to open a tab.

| Tab | Input | Values | Default and limits |
|---|---|---|---|
| every tab | `token` | Token address | |
| Profile | `address` | string |  |
| Profile | `chain` | solana, ethereum, base, bsc, arbitrum, optimism, polygon, avalanche, robinhood | solana |
| Profile | `range` | 1D, 7D, 30D, 1Y | 7D |
| Profile | `split` | number | 1 |
| Profile | `shares` | number |  |
| Profile | `mark` | number |  |
| Holders | `address` | e.g. `4U4U8oXwDyVXGeTffMXds4NAgBgLFwq3wNvTCRTSpump` |  |
| Holders | `chain` | solana | solana |
| Holders | `top` | 100, 500 | 500 |
| Holders | `trend` | 4D, 30D, 90D | 30D |
| Early buyers | `address` | e.g. `0x5dca35e149721d7fa598fdb6f239f5e3e4227777` |  |
| Early buyers | `chain` | solana, bsc, base, ethereum | solana |
| Early buyers | `mode` | minutes, wallets | minutes |
| Early buyers | `n` | minutes: 1, 60; wallets: 1, 100 | minutes: 5; wallets: 20 |
| Early buyers | `from` | unix seconds or ISO date | token creation (token_creation_info) |
| Holder quality | `address` | e.g. `JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN` |  |
| Holder quality | `depth` | 100, 200, 500, 1000, 5000, 10000 | 200 |
| Holder quality | `tz` | e.g. `UTC` |  |
| Top traders PnL | `address` | string |  |
| Top traders PnL | `chain` | solana, ethereum, base, bsc, arbitrum, optimism, polygon, avalanche, robinhood | solana |
| Top traders PnL | `time_frame` | 30m, 1h, 4h, 12h, 24h, 3d, 7d, 90d | 24h |
| Top traders PnL | `sort_by` | volume, trade, total_pnl, realized_pnl, unrealized_pnl | volume |
| Top traders PnL | `sort_type` | desc, asc | desc |
| Top traders PnL | `limit` | 10 to 100 | 50 |
| Top traders PnL | `wallet` | string |  |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/tabs/<tab>/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `profile:spacex`, `profile:ansem`, `profile:cz`, `profile:cashcat`, `profile:vlad`, `profile:sato`, `profile:ansem-portfolio`, `holders:tjr`, `early-buyers:tcc`, `holder-quality:wsol`, `top-traders:laptop`, `top-traders:pepe`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
| `MAX_SCAN_DEPTH` | Deepest Holder quality scan, in holders | 10000 |
| `IDENTITY_BATCHES_PER_HOUR` | Wallet-name lookups per visitor an hour, 100 wallets each | 120 |
