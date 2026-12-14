# Launchpad Board

Compare Solana's launchpads day by day, then open one launchpad on any chain for its tokens, pools, exit liquidity and a screener.

![Launchpad Board](preview.png)

On All launchpads, the saved 30-day view with daily launches, graduations and volume per launchpad. The page gives the date it was saved.

- **Chains:** All launchpads tab: Solana. Other tabs: Solana, Base, Ethereum, BNB Chain, Arbitrum, Optimism, Polygon, Avalanche, zkSync, Monad, Robinhood Chain, Arc
- **Lowest Birdeye Data plan:** Premium, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

## Tabs

| Tab | What it shows |
|---|---|
| All launchpads | Every Solana launchpad, day by day, with a weekly league table. Solana only for now. |
| One launchpad | One launchpad's board, set by a config. |
| Pool monitor | One token's pools: liquidity, volume, price per pool. |
| Exit liquidity | How much can be sold before price moves too far. |
| Token screener | Screen tokens by market-cap tier, volume and a quality gate. |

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

- Which Solana launchpads launched and graduated the most tokens in the last 30 days? `http://127.0.0.1:3000/?tab=all-launchpads&preset=solana`
- What trades on B20 on Base? `http://127.0.0.1:3000/?tab=board&preset=b20`
- How much of each B20 token could you actually sell? `http://127.0.0.1:3000/?tab=exit-liquidity&preset=b20`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Flaunchpad-board%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=launchpad-board&repository-name=launchpad-board)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `launchpad-board/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- The default view is a snapshot saved on 12 December 2026.
- Rebuilding 30 days live costs about 189,000 compute units and 34 minutes (measured 2026-12-11), so the owner refreshes it once a week with a script, not from the page.
- Date ranges on All launchpads must start within the last 30 days, which is how long Birdeye keeps launches.
- Exit liquidity is not available for Solana tokens. Outside Base it is an estimate from the 20 deepest pools.
- The screener's scores rank activity. They are not a safety check.

## Birdeye endpoints used

- [`GET /defi/v3/token/meme/list`](https://data.birdeye.so/docs/data-api/meme/get-defi-v3-token-meme-list)
- [`GET /defi/v3/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-ohlcv)
- [`GET /market/v1/blockchain-metrics`](https://data.birdeye.so/docs/data-api/dex-protocol/get-market-v1-blockchain-metrics)
- [`POST /blockchain/v1/account/detail/multiple`](https://data.birdeye.so/docs/blockchain-api/account/post-blockchain-v1-account-detail-multiple)
- [`GET /defi/v3/token/list`](https://data.birdeye.so/docs/data-api/tokenmarket-list/get-defi-v3-token-list)
- [`GET /defi/v3/token/market-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data-multiple)
- [`GET /defi/v3/token/trade-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-trade-data-multiple)
- [`GET /defi/v3/token/meta-data/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-multiple)
- [`GET /defi/v2/markets`](https://data.birdeye.so/docs/data-api/tokenmarket-list/get-defi-v2-markets)
- [`GET /defi/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-ohlcv)
- [`GET /defi/v3/token/exit-liquidity`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-exit-liquidity)
- [`GET /defi/v3/token/exit-liquidity/multiple`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-exit-liquidity-multiple)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
