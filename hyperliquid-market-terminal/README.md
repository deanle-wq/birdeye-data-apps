# Hyperliquid Market Terminal

Any Hyperliquid perp market: price, open interest, big positions and the liquidation map.

![Hyperliquid Market Terminal](preview.png)

On Market terminal, the mark price, open interest, mapped exposure, and a liquidation heat map with candles over it.

- **Chains:** Hyperliquid
- **Lowest Birdeye Data plan:** Lite, from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages) (read on 15 December 2026, not tested with a key on that plan)

## Tabs

| Tab | What it shows |
|---|---|
| Market terminal | Liquidation heatmap over 5-minute candles, position tape, top traders, wallet lookup. |
| Liquidation map card | One embeddable liquidation map card, refreshed every 5 s. |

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

- Where would NVIDIA perp positions be liquidated? `http://127.0.0.1:3000/?tab=terminal&preset=nvda`
- What does the Zcash perp market look like? `http://127.0.0.1:3000/?tab=terminal&preset=zec`
- Show the Anthropic liquidation map as one card. `http://127.0.0.1:3000/?tab=liquidation-card&preset=ant`

To change what the app shows, see [KNOBS.md](KNOBS.md).

## Publish it

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdeanle-wq%2Fbirdeye-data-apps%2Ftree%2Fmain%2Fhyperliquid-market-terminal%2Fapp&env=BIRDEYE_API_KEY,APP_ACCESS_KEY&envDescription=Your%20Birdeye%20Data%20API%20key%2C%20and%20a%20key%20of%20your%20choice%20that%20visitors%20must%20enter%20%28plain%20letters%2C%20digits%20and%20symbols%29.&envLink=https%3A%2F%2Fdata.birdeye.so&project-name=hyperliquid-market-terminal&repository-name=hyperliquid-market-terminal)

Or by hand: on Vercel, import your copy of this repository, set the root directory to `hyperliquid-market-terminal/app` and the framework to "Other", then add `BIRDEYE_API_KEY` in Environment Variables.

**Before you share the link:** Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

A request may run for 300 seconds. Vercel's free plan allows that with Fluid compute, which is on by default for new projects.

## Limits

- Market data comes from Hyperliquid's public API as well as Birdeye.
- The liquidation card can be framed only on a page of the same site.
- The heat map's history builds up in your browser. A first visit shows one reading.
- The top traders table covers all of Hyperliquid, not the chosen market only.

## Birdeye endpoints used

- [`GET /perps/v1/token/list`](https://data.birdeye.so/docs/perps-api/perps-token/get-perps-v1-token-list)
- [`GET /perps/v1/token/overview`](https://data.birdeye.so/docs/perps-api/perps-token/get-perps-v1-token-overview)
- [`GET /perps/v1/token/open_positions`](https://data.birdeye.so/docs/perps-api/perps-token/get-perps-v1-token-open-positions)
- [`GET /perps/v1/token/liquidation_map`](https://data.birdeye.so/docs/perps-api/perps-token/get-perps-v1-token-liquidation-map)
- [`GET /perps/v1/wallet/list`](https://data.birdeye.so/docs/perps-api/perps-wallet/get-perps-v1-wallet-list)
- [`GET /perps/v1/wallet/overview`](https://data.birdeye.so/docs/perps-api/perps-wallet/get-perps-v1-wallet-overview)
- [`GET /perps/v1/wallet/open_positions`](https://data.birdeye.so/docs/perps-api/perps-wallet/get-perps-v1-wallet-open-positions)

## Licence

MIT, see [app/LICENSE](app/LICENSE). Using the app needs your own Birdeye Data API key, under Birdeye's terms of service.
