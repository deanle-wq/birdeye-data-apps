# Tokenized Stock vs Market

A tokenized stock against the stock's last market-hours price, bar by bar, including while the stock market is closed.

![Tokenized Stock vs Market](preview.png)

For `nvda-weekend`: a chart of the token against NVIDIA's price, the widest gap while the market was closed (minus 7.06%), and a sentence on whether the other tokens of the stock moved with it.

- **Chains:** Robinhood Chain, Solana, Ethereum, Arbitrum, Base, BNB Chain
- **Lowest Birdeye Data plan:** Lite, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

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

- How far did the NVIDIA token on Robinhood Chain move over the 6 to 9 November weekend? `http://127.0.0.1:3000/?preset=nvda-weekend`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Ftokenized-stock-vs-market%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=tokenized-stock-vs-market&repository-name=tokenized-stock-vs-market)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `tokenized-stock-vs-market/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- The stock price is the median of the stock's other tokens on Birdeye in market hours, not a Nasdaq feed.
- A stock with no other token on Birdeye shows the token's own price only.
- Market hours follow the US clock and the NYSE holiday calendar. A closure nobody planned is not marked.
- The list of deploy dates covers Robinhood Chain only.

## Birdeye endpoints used

- [`GET /defi/v3/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-ohlcv)
- [`GET /defi/v3/ohlcv/pair`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-ohlcv-pair)
- [`GET /defi/v3/search`](https://data.birdeye.so/docs/data-api/search-utils/get-defi-v3-search)
- [`GET /defi/v3/token/meta-data/single`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-single)
- [`GET /defi/token_creation_info`](https://data.birdeye.so/docs/data-api/creation-trending/get-defi-token-creation-info)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
