# Birdeye Data apps

Ten small web apps on the [Birdeye Data API](https://data.birdeye.so). Each folder is one app: copy it, add your own API key and run it.

| App | What it answers | Chains | Lowest plan |
|---|---|---|---|
| [Narrative Watch](narrative-watch/README.md) | Every new launchpad token named after a keyword or event, hour by hour, on Solana and BNB Chain. | Solana, BNB Chain | Premium |
| [Pair Watch](pair-watch/README.md) | Every coin launched against one quote token on Solana, sorted into themes by name, with copies, volume, market cap and holders. | Solana | Premium |
| [Phase Watch](phase-watch/README.md) | Tag where any token is in its cycle (FOMO, running, cooling off, dumping, basing, rug, dead), and get an alert when a trending token changes phase. | Solana, Ethereum, BNB Chain, Base, Arbitrum, Optimism, Polygon, Avalanche | Premium |
| [Tokenized Stock vs Market](tokenized-stock-vs-market/README.md) | A tokenized stock against the stock's last market-hours price, bar by bar, including while the stock market is closed. | Robinhood Chain, Solana, Ethereum, Arbitrum, Base, BNB Chain | Lite |
| [Wallet Watch](wallet-watch/README.md) | One wallet or a list of wallets: flows, holdings, PnL, new buys, shared buys, dev history. | Solana, BNB Chain, Base, Ethereum, Robinhood Chain, Monad (Flow, PnL and Dev wallet read Solana wallets only) | Premium |
| [Token Investigation](token-investigation/README.md) | Any token, a full profile in sections: profile, holders, early buyers, holder quality and top traders. | Solana, Ethereum, Base, BNB Chain, Arbitrum, Optimism, Polygon, Avalanche, Robinhood Chain | Premium |
| [Launchpad Board](launchpad-board/README.md) | Compare Solana's launchpads day by day, then open one launchpad on any chain for its tokens, pools, exit liquidity and a screener. | All launchpads tab: Solana. Other tabs: Solana, Base, Ethereum, BNB Chain, Arbitrum, Optimism, Polygon, Avalanche, zkSync, Monad, Robinhood Chain, Arc | Premium |
| [Market Overview](market-overview/README.md) | Chain pulse, a sector board and smart-money flows. | Chain pulse: Solana. Other tabs: Solana, Ethereum, BNB Chain, Base, Arbitrum, Optimism, Polygon, Avalanche, zkSync, Monad, Robinhood Chain | Premium |
| [Hyperliquid Market Terminal](hyperliquid-market-terminal/README.md) | Any Hyperliquid perp market: price, open interest, big positions and the liquidation map. | Hyperliquid | Lite |
| [Birdeye Replayer](birdeye-replayer/README.md) | Replay any Solana token's chart with big trades, smart money, KOLs, snipers and the dev marked, or one wallet's trades on one token with an audited PnL. | Solana | Starter |

The lowest plan comes from [Birdeye's table of plans and endpoints](https://data.birdeye.so/docs/guides/data-accessibility-by-packages), read on 15 December 2026. It has not been tested with a key on that plan.

## Run one

```bash
git clone --depth 1 https://github.com/deanle-wq/birdeye-data-apps.git
cd birdeye-data-apps/narrative-watch/app
cp .env.example .env        # then put your key after BIRDEYE_API_KEY=
npm run dev                 # http://127.0.0.1:3000
```

Birdeye Replayer needs `npm install` first and opens on http://127.0.0.1:3180. Every app needs Node 20 or newer.

## Your key

- The key stays in `app/.env` on your computer or in your host's environment variables. The server reads it; the browser never receives it.
- `.env` is in `.gitignore`. Do not commit it.
- Set `APP_ACCESS_KEY` (a key of your choice, plain letters, digits and symbols) or the Upstash pair `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the host's environment variables. Without one of them, anyone with the link spends your Birdeye compute units.

## Licence

MIT, see [LICENSE](LICENSE). Birdeye Data and the Birdeye logo are trademarks of Birdeye; the licence covers the code and documents, not the trademarks.
