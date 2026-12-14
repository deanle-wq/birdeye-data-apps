# Phase Watch

Tag where any token is in its cycle (FOMO, running, cooling off, dumping, basing, rug, dead), and get an alert when a trending token changes phase.

![Phase Watch](preview.png)

A feed of phase changes in the last 48 hours, and a card per token with its phase and a 30-day chart.

- **Chains:** Solana, Ethereum, BNB Chain, Base, Arbitrum, Optimism, Polygon, Avalanche
- **Lowest Birdeye Data plan:** Premium, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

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

- Which trending Solana tokens between $100K and $50M just changed phase? `http://127.0.0.1:3000/?preset=trending-default`
- What phase are mihao, BLOB and DESSA in? `http://127.0.0.1:3000/?preset=backtest-sample`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Fphase-watch%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=phase-watch&repository-name=phase-watch)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `phase-watch/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- A phase is a label from price and volume rules, not advice.
- The alert feed covers trending tokens in the chosen market-cap range only.
- The rules and their odds were tested on 259 pump.fun tokens on Solana, up to 90 days old. Other chains use the same rules without that test, and older tokens get a label without odds.
- The liquidity check reads N/A on chains where Birdeye has no liquidity history, such as BNB Chain.

## Birdeye endpoints used

- [`GET /defi/token_trending`](https://data.birdeye.so/docs/data-api/creation-trending/get-defi-token-trending)
- [`GET /defi/token_creation_info`](https://data.birdeye.so/docs/data-api/creation-trending/get-defi-token-creation-info)
- [`GET /defi/v3/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-ohlcv)
- [`GET /defi/v3/liquidity/history/token`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-liquidity-history-token)
- [`GET /defi/v3/token/market-data`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data)
- [`GET /defi/v3/token/meta-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-multiple)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
