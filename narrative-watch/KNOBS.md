# What you can change in Narrative Watch

## Ask your AI tool

- Count every new token named after "your word" since yesterday 14:00 UTC, on Solana only.
- Split the count into three themes: pepe, frog king and wojak.
- Save this count as a preset, so that it opens from the menu.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?preset=safu`.

| Input | Values | Default and limits |
|---|---|---|
| `keywords` | e.g. `safu, lazarus` |  |
| `start` | e.g. `2026-10-29T20:05:00Z` | within the last 7 days for a live count |
| `baseline_days` | 0, 1, 2 |  |
| `chains` | solana, bsc |  |
| `title` | string |  |
| `event` | string |  |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `safu`, `kimchi`, `buffett`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
| `NARRATIVE_CUSTOM_MAX_CALLS` | Most Birdeye calls one custom count may make | 8000 |
