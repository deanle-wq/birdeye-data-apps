# Wallet Watch

One wallet or a list of wallets: flows, holdings, PnL, new buys, shared buys, dev history.

![Wallet Watch](preview.png)

On the Flow tab, transfers out of the Binance wallet by hour and by token. The menu box at the top sends one wallet or a list to every tab.

- **Chains:** Solana, BNB Chain, Base, Ethereum, Robinhood Chain, Monad (Flow, PnL and Dev wallet read Solana wallets only)
- **Lowest Birdeye Data plan:** Premium, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

## Tabs

| Tab | What it shows |
|---|---|
| Flow | Money in and out of one wallet, with a clock to a destination. |
| Portfolio | Holdings and net worth per wallet and combined. |
| PnL by token | Realized and unrealized PnL per token for one wallet. |
| New buys | New buys across a wallet list. |
| Bought together | Tokens several wallets bought, who was first, and who followed. |
| Dev wallet | Every token a dev wallet created and how each one ended. |

## Run it

You need Node 20 or newer and a [Birdeye Data API key](https://data.birdeye.so).

```bash
cd app
cp .env.example .env        # then put your key after BIRDEYE_API_KEY=
npm run dev                 # http://127.0.0.1:3000
npm test                    # tests that need a key are skipped without one
```

There is no install step. To use another port: `PORT=3010 npm run dev`.

Ready-made examples to open once it runs:

- Where is Binance's Solana hot wallet sending money this hour? `http://127.0.0.1:3000/?tab=flow&preset=binance-sol-hot-wallet`
- What are ten Solana KOLs buying now? `http://127.0.0.1:3000/?tab=new-buys&preset=kol-active`
- Which tokens did the same KOLs buy together? `http://127.0.0.1:3000/?tab=together&preset=kol-top10`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Fwallet-watch%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=wallet-watch&repository-name=wallet-watch)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `wallet-watch/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- Flow and Bought together read many trades, so they start from their own button.
- A wallet address broken by a space is read up to the space.
- A tab that reads one wallet takes the first one in a list.
- The Portfolio tab reads Solana wallets. A 0x wallet shows no holdings there.
- A wallet with more than 500 swaps in the chosen window is cut at 500 on the New buys and Bought together tabs.
- The Dev wallet tab needs pump.fun's public list of created tokens, which returns the 250 largest.

## Birdeye endpoints used

- [`POST /wallet/v2/transfer`](https://data.birdeye.so/docs/data-api/balance-transfer/post-wallet-v2-transfer)
- [`POST /identity/v1/multiple`](https://data.birdeye.so/docs/data-api/wallet-identity/post-identity-v1-multiple)
- [`GET /wallet/v2/balance-change`](https://data.birdeye.so/docs/data-api/balance-transfer/get-wallet-v2-balance-change)
- [`GET /defi/price`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-price)
- [`GET /wallet/v2/current-net-worth`](https://data.birdeye.so/docs/data-api/wallet-networth-pnl/get-wallet-v2-current-net-worth)
- [`GET /defi/v3/token/meta-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-multiple)
- [`POST /wallet/v2/pnl/details`](https://data.birdeye.so/docs/data-api/wallet-networth-pnl/post-wallet-v2-pnl-details)
- [`GET /trader/txs/seek_by_time`](https://data.birdeye.so/docs/data-api/transactions/get-trader-txs-seek-by-time)
- [`GET /defi/v3/token/market-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data-multiple)
- [`GET /defi/v3/token/txs`](https://data.birdeye.so/docs/data-api/transactions/get-defi-v3-token-txs)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
