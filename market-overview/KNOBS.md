# What you can change in Market Overview

## Ask your AI tool

- Replace the privacy sector with these ten tokens: (addresses).
- Show the top 20 tokens by volume on BNB Chain on the Sector board.
- Show money flow for my token, with sniper and dev wallets too.

## Inputs

Each input works in the page's form and in the link, for example `http://127.0.0.1:3000/?tab=pulse&preset=solana`. Put `?tab=<tab>` in front to open a tab.

| Tab | Input | Values | Default and limits |
|---|---|---|---|
| Chain pulse | `chain` | solana, ethereum, bsc, base, robinhood | solana · cards answer on solana only |
| Chain pulse | `signature` | e.g. `39FeSE4ykBAZiFsSJrhAKoqTszXF8fbTMZE1oEu5c91AuYq9t1vcg8wsXxYigdXNm22QAHCJ6oUG23Mnr4bKF5ao` |  |
| Chain pulse | `account` | e.g. `99wRz6QVMo8HbDQTrv4GrFEUPymiiZeXtzjs3JGVbFNs` |  |
| Chain pulse | `token` | e.g. `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |  |
| Chain pulse | `owner` | address | empty = the transaction's first signer |
| Chain pulse | `days` | 2 to 60 | 30 |
| Chain pulse | `cards` | heartbeat, market, transaction, account, account-batch, inventory, token, metadata-batch |  |
| Sector board | `tokens` | e.g. `ARXwZkNAtzPfdcoqQiduJn8EPv9fKiDfGn2KyggyDrFs` |  |
| Sector board | `top` | 1 to 50 | used when tokens is empty |
| Sector board | `chain` | solana, ethereum, bsc, base, arbitrum, optimism, polygon, avalanche, zksync, monad, robinhood | solana |
| Sector board | `protocols` | slug[] | DefiLlama protocol slugs for revenue |
| Money flow | `address` | e.g. `9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump` |  |
| Money flow | `tokens` | address[] |  |
| Money flow | `cards` | flow, overview, trade, batch, tags, smart-list |  |
| Money flow | `frames` | 30m, 1h, 2h, 4h, 8h, 24h | 1h, 4h, 8h, 24h |
| Money flow | `overview_frames` | 30m, 1h, 2h, 4h, 8h, 24h | 1h, 4h, 24h |
| Money flow | `window` | 1m, 5m, 30m, 1h, 2h, 4h, 8h, 24h | 24h |
| Money flow | `tags` | smart_trader, kol, sniper, dev | smart_trader, kol |
| Money flow | `hours` | 1 to 48 | 24 |
| Money flow | `interval` | 1d, 7d, 30d | 1d |
| Money flow | `sort` | smart_traders_no, net_flow, market_cap | smart_traders_no |
| Money flow | `style` | all, risk_averse, risk_balancers, trenchers | all |
| Money flow | `chain` | solana | solana |

## Presets

A preset is a ready-made set of inputs. Each one is a small JSON file in `app/tabs/<tab>/presets/`. To add your own, copy a file, change its `id`, `label` and `inputs`, and add the id to `index.json` in the same folder. The `default` in `index.json` is the one that opens first.

Presets in this app: `pulse:solana`, `sectors:solana-privacy`, `sectors:top-volume`, `sectors:pools-trade`, `sectors:standard-reserve`, `money-flow:ansem`.

## Settings

Set these in `app/.env` on your computer, or in the host's environment variables, then restart or redeploy.

| Setting | What it does | Default |
|---|---|---|
| `BIRDEYE_API_KEY` | Your Birdeye Data API key | none, required |
| `APP_ACCESS_KEY` | Makes the app private: the page asks each visitor for this key once | off |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Share the request limits between server instances | off |
| `RATE_LIMIT_PER_MIN` | Requests a minute per visitor | 60 |
| `HEAVY_LIMIT_PER_HOUR` | Large jobs an hour per visitor | 6 |
| `SOLANA_RPC_URL` | Your own Solana server for the heartbeat | a public one |
