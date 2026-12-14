# Birdeye Replayer

Replay any Solana token's chart with big trades, smart money, KOLs, snipers and the dev marked, or one wallet's trades on one token with an audited PnL.

![Birdeye Replayer](preview.png)

A player that replays the chart, with markers for the wallets that traded, and a PnL card for the wallet view.

- **Chains:** Solana
- **Lowest Birdeye Data plan:** Starter, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

## Run it

You need Node 20 or newer and a [Birdeye Data API key](https://data.birdeye.so).

```bash
cd app
cp .env.example .env        # then put your key after BIRDEYE_API_KEY=
npm install
npm run dev                 # http://127.0.0.1:3180
npm test                    # tests that need a key are skipped without one
```

Ready-made examples to open once it runs:

- Replay WIF over the last 7 days with the big wallets marked. `http://127.0.0.1:3180/?preset=wif-chart`
- Replay one WIF trader's buys and sells and check the PnL. `http://127.0.0.1:3180/?preset=wif-wallet`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Fbirdeye-replayer%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=birdeye-replayer&repository-name=birdeye-replayer)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `birdeye-replayer/app` and the framework to "Next.js", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units. Birdeye Replayer refuses to run on Vercel until one of them, or `SITE_PASSWORD`, is set.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- Needs `npm install` before it runs.
- On a public deploy it refuses to run until Upstash, `APP_ACCESS_KEY` or `SITE_PASSWORD` is set.
- A wallet with about 3,300 trades costs about 820 compute units (the packer's figure).
- Birdeye does not tag wallets on very large tokens such as SOL, USDC and BONK. Big trades still show.
- Market cap on the chart is price times today's supply, not the supply at that time.
- Tokens that arrived by transfer have no known cost, so some wallets get a low-confidence PnL.

## Birdeye endpoints used

- [`GET /defi/v3/token/meta-data/single`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-meta-data-single)
- [`GET /defi/v3/token/market-data`](https://data.birdeye.so/docs/data-api/stats/get-defi-v3-token-market-data)
- [`GET /defi/price`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-price)
- [`GET /defi/v3/ohlcv`](https://data.birdeye.so/docs/data-api/price-ohlcv/get-defi-v3-ohlcv)
- [`GET /defi/v3/token/txs-by-volume`](https://data.birdeye.so/docs/data-api/transactions/get-defi-v3-token-txs-by-volume)
- [`GET /token/v1/wallet-tags-tracker`](https://data.birdeye.so/docs/data-api/holder/get-token-v1-wallet-tags-tracker)
- [`GET /token/v1/wallet-tags-tracker/details`](https://data.birdeye.so/docs/data-api/holder/get-token-v1-wallet-tags-tracker-details)
- [`GET /identity/v1/single`](https://data.birdeye.so/docs/data-api/wallet-identity/get-identity-v1-single)
- [`GET /wallet/v2/pnl/multiple`](https://data.birdeye.so/docs/data-api/wallet-networth-pnl/get-wallet-v2-pnl-multiple)
- [`GET /wallet/v2/balance-change`](https://data.birdeye.so/docs/data-api/balance-transfer/get-wallet-v2-balance-change)
- [`GET /defi/v3/token/txs`](https://data.birdeye.so/docs/data-api/transactions/get-defi-v3-token-txs)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
