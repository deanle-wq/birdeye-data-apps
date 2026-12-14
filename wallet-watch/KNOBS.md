# What you can change in Wallet Watch

## Ask your AI tool

- Open the app on these five wallets and give each one a name.
- Show only buys above $500 from the last 24 hours.
- List the tokens that at least three of these wallets bought in the last week.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?tab=flow&preset=binance-sol-hot-wallet`. Put `?tab=<tab>` in front to open a tab.

| Tab | Input | Values | Default and limits |
|---|---|---|---|
| every tab | `wallet` | Wallet or wallet list | |
| Flow | `wallet` | e.g. `8DfHuYFv7VQ6wgcGtVDN2vtFn5ezF52hHNtPWYcqm8hU` |  |
| Flow | `direction` | out, in, both | out |
| Flow | `token` | string | a mint, or SOL for native SOL plus wrapped SOL |
| Flow | `hours` | 1 to 2160 | 24 |
| Flow | `destination` | string | a Solana address, or a Birdeye label/entity text such as Kraken; turns on the clock |
| Flow | `gap` | 1 to 720 | 24 · clock: transfers closer than this many hours are one batch |
| Flow | `exclude` | string | a Birdeye entity whose wallets count as the wallet's own, e.g. Binance |
| Flow | `title` | string |  |
| Portfolio | `wallets` | e.g. `Main:2heJbC32Tpfcb3nbUb5ER61K11FGZVfVGtVnDm6LDogF` | up to 20 Solana addresses, optional label (an 0x address shows no holdings) |
| Portfolio | `title` | string |  |
| PnL by token | `wallet` | e.g. `2heJbC32Tpfcb3nbUb5ER61K11FGZVfVGtVnDm6LDogF` |  |
| PnL by token | `chains` | solana, bsc, base, ethereum, robinhood, monad | solana for a Solana address; any of the five EVM chains for an 0x address (default all five) |
| PnL by token | `duration` | all, 90d, 30d, 7d, 24h |  |
| PnL by token | `title` | string |  |
| New buys | `wallets` | e.g. `#1 Unipcs:2heJbC32Tpfcb3nbUb5ER61K11FGZVfVGtVnDm6LDogF, 0x0a6ebed0155edb4b21d92ad02897a626cd90119e` | 1-20; Solana or 0x addresses, optional label (same format as the Portfolio tab) |
| New buys | `hours` | integer | 24 · 1-168 |
| New buys | `min_usd` | number | 10 |
| New buys | `per_wallet` | integer | 6 · 1-20 |
| New buys | `evm_chain` | bsc, base, ethereum | bsc |
| New buys | `title` | string |  |
| Bought together | `wallets` | e.g. `Flames:6aXFYXbFob1ZKAEDCcqZnX2vooA3TgEqDoy5dAQbeWoV, trunoest:ardinRsN1mNYVeoJWTBsWeYeXvuR9UUDGMsCDKpb6AT` | 2-20; Solana or 0x addresses, optional label (same format as the Portfolio tab) |
| Bought together | `hours` | integer | 48 · 1-168 |
| Bought together | `min_usd` | number | 50 |
| Bought together | `min_wallets` | integer | 2 · 2-20, at most the list size |
| Bought together | `evm_chain` | bsc, base, ethereum | bsc |
| Bought together | `title` | string |  |
| Dev wallet | `wallet` | e.g. `yHCxHBEaJW5tbndqC8JciSThr7U1cqLpdcsvHcx6PRe` |  |
| Dev wallet | `check` | 0 to 250 | 40 · tokens re-checked live on Birdeye, largest pump.fun market cap first |
| Dev wallet | `min_liquidity` | 0 to 10000000 | 1000 · USD liquidity at or above which a checked token is still trading |
| Dev wallet | `title` | string |  |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/tabs/<tab>/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `flow:binance-sol-hot-wallet`, `flow:pumpfun-fee-to-kraken`, `portfolio:fomo-top5`, `portfolio:kol-top10`, `pnl:fomo-unipcs`, `new-buys:kol-active`, `new-buys:fomo-active`, `together:kol-top10`, `dev:superman`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
| `FLOW_MAX_CALLS` | Most transfer pages one Flow read may open | 80 |
