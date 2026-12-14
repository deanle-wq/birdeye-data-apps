# What you can change in Birdeye Replayer

## Ask your AI tool

- Open on this token and replay it from launch: (address).
- Replay 1 November to 8 November only.
- Show this wallet's trades on this token: (wallet, token).

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3180/?preset=wif-chart`.

| Input | Values | Default and limits |
|---|---|---|
| `view` | chart, wallet | URL ?view=; a ?wallet= without ?view= opens the wallet view |
| `token` | e.g. `EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm` | both views; URL ?token= (alias ?mint=) |
| `window` | 24h, 7d, 30d, full, launch, ath | chart view; or exact UTC bounds as unix seconds or ISO dates, e.g. 2026-11-01..2026-11-08 (also ?from=&to=); empty = last 7 days, or full history for a token younger than 8 days |
| `wallet` | e.g. `5g1mPDQMYUc7ic4DwaSGHkvgdykbFZsjiswR8eKfdn8E` | wallet view |
| `preset` | wif-chart, wif-wallet | explicit URL inputs override the preset's values |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first. Birdeye Replayer also lists its presets in `app/src/lib/inputs.ts`.

Presets in this app: `wif-chart`, `wif-wallet`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MINUTE` | Requests a minute per visitor | 20 |
| `REPLAY_MAX_TRADES` | Wallets with more trades than this are sampled | 7500 |
| `CACHE_TTL_SECONDS` | How long an answer is kept in memory | 300 |
| `SITE_PASSWORD` | One password for the whole site | off |
