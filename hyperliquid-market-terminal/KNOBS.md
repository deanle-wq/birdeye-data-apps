# What you can change in Hyperliquid Market Terminal

## Ask your AI tool

- Open on the Bitcoin market instead of NVIDIA.
- Refresh the liquidation card every 30 seconds instead of every 5.
- Put the Tesla liquidation card in a frame on another page of my site.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?tab=terminal&preset=nvda`. Put `?tab=<tab>` in front to open a tab.

| Tab | Input | Values | Default and limits |
|---|---|---|---|
| every tab | `market` | Market | |
| Market terminal | `market` | e.g. `xyz:NVDA` |  |
| Liquidation map card | `market` | e.g. `xyz:ANT` |  |
| Liquidation map card | `embed` | boolean |  |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/tabs/<tab>/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `terminal:nvda`, `terminal:zec`, `terminal:pons`, `terminal:sol`, `terminal:spcx`, `liquidation-card:ant`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
