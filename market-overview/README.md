# Market Overview

Chain pulse, a sector board and smart-money flows.

![Market Overview](preview.png)

On Chain pulse, a live heartbeat of one Solana transaction type and a 30-day chart of volume, trades and tokens.

- **Chains:** Chain pulse: Solana. Other tabs: Solana, Ethereum, BNB Chain, Base, Arbitrum, Optimism, Polygon, Avalanche, zkSync, Monad, Robinhood Chain
- **Lowest Birdeye Data plan:** Premium, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

## Tabs

| Tab | What it shows |
|---|---|
| Chain pulse | Chain heartbeat and snapshot cards. |
| Sector board | Price, volume and revenue for a list of tokens. |
| Money flow | Smart money and tagged-wallet flows into a token. |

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

- What is Solana doing right now? `http://127.0.0.1:3000/?tab=pulse&preset=solana`
- How is the Solana privacy sector trading? `http://127.0.0.1:3000/?tab=sectors&preset=solana-privacy`
- Where is smart money moving around ANSEM? `http://127.0.0.1:3000/?tab=money-flow&preset=ansem`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Fmarket-overview%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=market-overview&repository-name=market-overview)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `market-overview/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- Chain pulse reads Solana only.
- The Sector board adds revenue figures from DefiLlama where a protocol is listed there.
- Money flow reads Solana tokens only. One wallet can count in two groups, so the groups do not add up to a total.
- The live heartbeat uses a public Solana server, which can refuse calls when it is busy. Your own server address fixes that.

## Birdeye endpoints used

- [`GET /market/v1/blockchain-metrics`](https://data.birdeye.so/docs/data-api/dex-protocol/get-market-v1-blockchain-metrics)
- [`GET /blockchain/v1/transaction/detail`](https://data.birdeye.so/docs/blockchain-api/transaction/get-blockchain-v1-transaction-detail)
- [`GET /blockchain/v1/account/detail`](https://data.birdeye.so/docs/blockchain-api/account/get-blockchain-v1-account-detail)
- [`POST /blockchain/v1/account/detail/multiple`](https://data.birdeye.so/docs/blockchain-api/account/post-blockchain-v1-account-detail-multiple)
- [`GET /blockchain/v1/account/token-accounts`](https://data.birdeye.so/docs/blockchain-api/account/get-blockchain-v1-account-token-accounts)
- [`GET /blockchain/v1/token/metadata`](https://data.birdeye.so/docs/blockchain-api/token/get-blockchain-v1-token-metadata)
- [`POST /blockchain/v1/token/metadata/multiple`](https://data.birdeye.so/docs/blockchain-api/token/post-blockchain-v1-token-metadata-multiple)
- [`GET /defi/v3/token/trade-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-trade-data-multiple)
- [`GET /defi/v3/token/market-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data-multiple)
- [`GET /defi/v3/token/meta-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-multiple)
- [`GET /defi/v3/token/list`](https://data.birdeye.so/docs/data-api/tokenmarket-list/get-defi-v3-token-list)
- [`POST /defi/v3/token/money-flow`](https://data.birdeye.so/docs/data-api/smart-money/post-defi-v3-token-money-flow)
- [`GET /defi/token_overview`](https://data.birdeye.so/docs/data-api/stats/get-defi-token-overview)
- [`GET /defi/v3/token/trade-data/single`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-trade-data-single)
- [`GET /token/v1/wallet-tags-tracker`](https://data.birdeye.so/docs/data-api/holder/get-token-v1-wallet-tags-tracker)
- [`GET /smart-money/v1/token/list`](https://data.birdeye.so/docs/data-api/smart-money/get-smart-money-v1-token-list)
- [`GET /defi/v3/token/meta-data/single`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-single)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
