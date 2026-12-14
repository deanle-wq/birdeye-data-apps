# Narrative Watch

Every new launchpad token named after a keyword or event, hour by hour, on Solana and BNB Chain.

![Narrative Watch](preview.png)

A headline question, a count of tokens, the pace against the days before, an hourly chart and a table of themes.

- **Chains:** Solana, BNB Chain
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

- How many tokens did the Binance hack spawn? `http://127.0.0.1:3000/?preset=safu`
- How many copies of $KIMCHI followed it on Solana? `http://127.0.0.1:3000/?preset=kimchi`
- How many tokens were named after Warren Buffett after Berkshire's announcement? `http://127.0.0.1:3000/?preset=buffett`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Fnarrative-watch%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=narrative-watch&repository-name=narrative-watch)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `narrative-watch/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- A new keyword starts from the Count button and fills in over several minutes.
- Only tokens from launchpads Birdeye tracks are counted.
- A count lives in the server's memory and starts again after the server restarts.
- A new count can start at most 7 days back. It reads every launch in that window, about 45,000 a day on Solana, and stops after 8,000 Birdeye calls.
- Some hours carry few or no Flap launches from BNB Chain (seen on 9 and 12 December 2026). The page says how many such hours are in the window.
- The Kimchi preset has no saved prices, so its peak market cap shows N/A.

## Birdeye endpoints used

- [`GET /defi/v3/token/meme/list`](https://data.birdeye.so/docs/data-api/meme/get-defi-v3-token-meme-list)
- [`GET /defi/v3/token/market-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data-multiple)
- [`GET /defi/v3/token/trade-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-trade-data-multiple)
- [`GET /defi/v3/token/meta-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-multiple)
- [`GET /defi/v3/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-ohlcv)
- [`GET /defi/v3/search`](https://data.birdeye.so/docs/data-api/search-utils/get-defi-v3-search)
- [`GET /defi/token_creation_info`](https://data.birdeye.so/docs/data-api/creation-trending/get-defi-token-creation-info)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
