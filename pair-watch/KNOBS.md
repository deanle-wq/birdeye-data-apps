# What you can change in Pair Watch

## Ask your AI tool

- Show every coin launched against this token: (address). Group the names into dogs, frogs and cats.
- Count only the pools where my token is the quote side, since 1 December.
- Mark the time of the announcement and show how far each coin has moved since then.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?preset=ttwo-gta6`.

| Input | Values | Default and limits |
|---|---|---|
| `quote` | e.g. `TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo` |  |
| `chain` | solana |  |
| `themes` | e.g. `Frogs=pepe|frog;Dogs=dog|inu` | up to 8 themes, 12 words each |
| `search` | e.g. `pepe, frog` | up to 10; needs at least one theme |
| `since` | e.g. `2026-09-09` |  |
| `milestone` | e.g. `2026-11-18T11:00:00Z|the unlock` |  |
| `baselines` | e.g. `2026-11-19T14:30:00Z|Since Nasdaq opened` | up to 3 |
| `sides` | both, quote |  |
| `title` | string |  |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `ttwo-gta6`, `anthropic-prestocks`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
| `PAIR_REFRESH_SECONDS` | Seconds between two refreshes once everything is read | 60 |
| `PAIR_SCAN_PAGES` | Market pages read per refresh while a new token is being read | 250 |
| `PAIR_MAX_CENSUS_PAGES` | Most market pages read for one token, 20 markets a page | 2500 |
| `PAIR_RESPOND_MS` | Longest wait before the page gets what is read so far, in milliseconds | 25000 |
