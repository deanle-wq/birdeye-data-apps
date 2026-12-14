# Pair Watch

Every coin launched against one quote token on Solana, sorted into themes by name, with copies, volume, market cap and holders.

![Pair Watch](preview.png)

A count of coins launched, themes with their top coins, families of copies, and a leaderboard. On a first open the page says "Still building" and fills in over several minutes.

- **Chains:** Solana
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

- Which GTA VI coins are paired with Take-Two's token? `http://127.0.0.1:3000/?preset=ttwo-gta6`
- Which coins are paired with Anthropic PreStocks? `http://127.0.0.1:3000/?preset=anthropic-prestocks`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Fpair-watch%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=pair-watch&repository-name=pair-watch)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `pair-watch/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- A large quote token takes several minutes to read in full.
- If Birdeye refuses calls for a minute, the page says so and shows the saved snapshot.
- A new quote token starts only from the Watch button.
- A token you enter yourself is read up to its 50,000 busiest markets.
- Solana only.

## Birdeye endpoints used

- [`GET /defi/v2/markets`](https://data.birdeye.so/docs/data-api/tokenmarket-list/get-defi-v2-markets)
- [`GET /defi/token_overview`](https://data.birdeye.so/docs/data-api/stats/get-defi-token-overview)
- [`GET /defi/v3/token/meta-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-multiple)
- [`GET /defi/v3/token/market-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data-multiple)
- [`GET /defi/v3/token/trade-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-trade-data-multiple)
- [`GET /defi/v3/search`](https://data.birdeye.so/docs/data-api/search-utils/get-defi-v3-search)
- [`GET /defi/v3/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-ohlcv)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
