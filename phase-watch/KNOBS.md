# What you can change in Phase Watch

## Ask your AI tool

- Watch trending tokens between $1M and $20M on Base instead of Solana.
- Tag these five tokens and tell me which ones changed phase today: (addresses).
- Show phase changes from the last 24 hours only.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?preset=trending-default`.

| Input | Values | Default and limits |
|---|---|---|
| `view` | tag, feed | feed |
| `tokens` | e.g. `4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump` | 1 to 10 per run |
| `chain` | solana, ethereum, bsc, base, arbitrum, optimism, polygon, avalanche | solana |
| `min_mcap` | e.g. `100K` | 100000 |
| `max_mcap` | e.g. `50M` | 50000000 |
| `min_liquidity` | e.g. `10K` | 10000 |
| `hours` | e.g. `48` | 48 · 1 to 720 |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `trending-default`, `backtest-sample`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
