# What you can change in Launchpad Board

## Ask your AI tool

- Show the launchpad with this platform address on Solana: (address).
- Show the exit liquidity of these five Base tokens: (addresses).
- Screen tokens on Base with at least 200 holders and 100 traders.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?tab=all-launchpads&preset=solana`. Put `?tab=<tab>` in front to open a tab.

| Tab | Input | Values | Default and limits |
|---|---|---|---|
| All launchpads | `chain` | solana | other Birdeye chains answer 'not supported yet' until they have a launchpad lineup in app/presets/chains/<chain>.json |
| All launchpads | `days` | e.g. `7` | 1 to 30: the last N complete UTC days, plus today so far |
| All launchpads | `from` | e.g. `2026-11-20` | within the last 30 days (Birdeye's meme list keeps about 30 days of launches) |
| All launchpads | `to` | e.g. `2026-11-26` |  |
| One launchpad | `preset` | b20, otc, stonkfun, uselaunch | b20 |
| One launchpad | `list` | token_list, meme_list, public_list, addresses | how the token list is found |
| One launchpad | `chain` | base, solana, ethereum, bsc, arbitrum, optimism, polygon, avalanche, zksync, monad, robinhood | solana |
| One launchpad | `prefixes` | e.g. `0xb200000000000000,0xb201000000000000` |  |
| One launchpad | `pages` | 1, 10 | 10 |
| One launchpad | `vol_floor` | usd | 250 |
| One launchpad | `platform_ids` | e.g. `FyHBKPyb7ZP5KMP8TeT8wtU5GYypqXK59gvBPQaEF8iu` |  |
| One launchpad | `provider` | otc |  |
| One launchpad | `addresses` | csv |  |
| One launchpad | `max_tokens` | 10, 300 | 100 |
| One launchpad | `type_rules` | e.g. `0xb201:Stablecoin` |  |
| One launchpad | `default_type` | e.g. `Asset` |  |
| Pool monitor | `token` | e.g. `0xB2000000000000000000007BF6D5cBb0E24cB301` |  |
| Pool monitor | `chain` | base, solana, ethereum, bsc, arbitrum, optimism, polygon, avalanche, zksync, monad, robinhood | base |
| Exit liquidity | `tokens` | e.g. `0x4200000000000000000000000000000000000006` |  |
| Exit liquidity | `chain` | base, ethereum, bsc, arbitrum, optimism, polygon, avalanche, zksync, monad, robinhood, solana | base |
| Exit liquidity | `assets` | e.g. `ETH, WETH, USDC, USDT` |  |
| Exit liquidity | `embed` | boolean |  |
| Token screener | `preset` | otc | otc |
| Token screener | `universe` | birdeye, otc | birdeye |
| Token screener | `chain` | solana, base, ethereum, bsc, arbitrum, optimism, polygon, avalanche, zksync, monad | solana |
| Token screener | `sort` | volume_24h_usd, market_cap, recent_listing_time | volume_24h_usd |
| Token screener | `pages` | 1, 5 | 3 |
| Token screener | `floor` | usd | 5000 |
| Token screener | `mid` | usd | 100000 |
| Token screener | `large` | usd | 1000000 |
| Token screener | `min_holders` | int | 50 |
| Token screener | `min_traders` | int | 25 |
| Token screener | `trade_hours` | int | 24 |
| Token screener | `max_holders` | int | 100000 |
| Token screener | `fresh_hours` | int | 24 |
| Token screener | `fresh_min_holders` | int | 25 |
| Token screener | `fresh_min_traders` | int | 15 |
| Token screener | `fresh_trade_hours` | int | 1 |
| Token screener | `top` | 1, 50 | 12 |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/tabs/<tab>/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `all-launchpads:solana`, `board:b20`, `board:otc`, `board:stonkfun`, `board:uselaunch`, `board:argus`, `pools:b20`, `exit-liquidity:b20`, `screener:otc`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
| `RADAR_MAX_CALLS` | Most Birdeye calls one live build may make | 8000 |
