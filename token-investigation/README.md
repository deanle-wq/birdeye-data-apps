# Token Investigation

Any token, a full profile in sections: profile, holders, early buyers, holder quality and top traders.

![Token Investigation](preview.png)

On the Profile tab, price, market cap, liquidity, holders, a price chart, security flags and the token's markets.

- **Chains:** Solana, Ethereum, Base, BNB Chain, Arbitrum, Optimism, Polygon, Avalanche, Robinhood Chain
- **Lowest Birdeye Data plan:** Premium, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

## Tabs

| Tab | What it shows |
|---|---|
| Profile | Token profile and market data. |
| Holders | Holders, the bubble map and holder count vs price. |
| Early buyers | Do the first N buyers still hold? |
| Holder quality | Holder identity scan (.sol domains) with a shareable PNG. |
| Top traders PnL | PnL of the token's top traders. |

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

- What does SpaceX PreStocks look like per share? `http://127.0.0.1:3000/?tab=profile&preset=spacex`
- Did the first buyers of $TCC hold? `http://127.0.0.1:3000/?tab=early-buyers&preset=tcc`
- Who are the top traders of $PEPE today? `http://127.0.0.1:3000/?tab=top-traders&preset=pepe`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Ftoken-investigation%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=token-investigation&repository-name=token-investigation)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `token-investigation/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- The holder-quality scan of a large token is costly (about 33,000 compute units for the top 10,000 holders, worked out from the call count).
- A 0x address needs an EVM chain picked in the chain menu.
- The Holders and Holder quality tabs read Solana tokens only.
- Birdeye has no security flags for some tokens. The page shows a note instead.
- Early buyers checks at most 100 wallets. A wallet that moved its tokens to another wallet reads as exited.

## Birdeye endpoints used

- [`GET /defi/token_overview`](https://data.birdeye.so/docs/data-api/stats/get-defi-token-overview)
- [`GET /defi/token_security`](https://data.birdeye.so/docs/data-api/security/get-defi-token-security)
- [`GET /defi/v2/markets`](https://data.birdeye.so/docs/data-api/tokenmarket-list/get-defi-v2-markets)
- [`GET /defi/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-ohlcv)
- [`GET /defi/price`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-price)
- [`GET /defi/v3/token/market-data`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data)
- [`GET /defi/v3/token/holder`](https://data.birdeye.so/docs/data-api/holder/get-defi-v3-token-holder)
- [`GET /token/v1/holder/chart`](https://data.birdeye.so/docs/data-api/holder/get-token-v1-holder-chart)
- [`GET /defi/history_price`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-history-price)
- [`GET /defi/token_creation_info`](https://data.birdeye.so/docs/data-api/creation-trending/get-defi-token-creation-info)
- [`GET /defi/v3/token/txs`](https://data.birdeye.so/docs/data-api/transactions/get-defi-v3-token-txs)
- [`GET /wallet/v2/balance-change`](https://data.birdeye.so/docs/data-api/balance-transfer/get-wallet-v2-balance-change)
- [`GET /defi/v3/token/meta-data/single`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-single)
- [`POST /identity/v1/multiple`](https://data.birdeye.so/docs/data-api/wallet-identity/post-identity-v1-multiple)
- [`GET /defi/v2/tokens/top_traders`](https://data.birdeye.so/docs/data-api/wallet-networth-pnl/get-defi-v2-tokens-top-traders)
- [`GET /wallet/v2/pnl/multiple`](https://data.birdeye.so/docs/data-api/wallet-networth-pnl/get-wallet-v2-pnl-multiple)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
