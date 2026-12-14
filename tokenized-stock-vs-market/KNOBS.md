# What you can change in Tokenized Stock vs Market

## Ask your AI tool

- Compare the Tesla token on Solana with Tesla's price since Friday.
- Add a marker at the time the news came out, with this label.
- Use only these two tokens as the reference for the stock price: (addresses).

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?preset=nvda-weekend`.

| Input | Values | Default and limits |
|---|---|---|
| `token` | e.g. `0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC` |  |
| `chain` | robinhood, solana, ethereum, arbitrum, base, bsc | robinhood |
| `ticker` | e.g. `NVDA` |  |
| `from` | e.g. `2026-11-06T09:00Z` | default the last 4 days; at most 60 days |
| `to` | e.g. `2026-11-10T01:00Z` |  |
| `pool` | e.g. `0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3` |  |
| `marker` | e.g. `2026-11-08T20:12Z|CNBC publishes the story` |  |
| `peers` | e.g. `solana:<mint>,base:0x…` | Birdeye search for the ticker |
| `perp` | e.g. `xyz:NVDA` | empty: the Birdeye reference |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `nvda-weekend`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
