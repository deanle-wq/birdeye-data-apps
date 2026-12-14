# Launchpad Board (app folder)

Compare Solana's launchpads day by day, then open one launchpad on any chain for its tokens, pools, exit liquidity and a screener. Full description: [../README.md](../README.md).

```bash
cp .env.example .env        # then put your key after BIRDEYE_API_KEY=
npm run dev                 # http://127.0.0.1:3000
npm test                    # tests that need a key are skipped without one
```

Node 20 or newer. No `npm install`: there are no packages to install.

| Path | What it is |
|---|---|
| `tabs/<tab>/` | one small app per tab: its page, its `api/`, its `presets/` and its `tests/` |
| `tabs.json`, `shell.js`, `index.html` | the tab bar around them |
| `tabs/<tab>/api/_lib/birdeye.mjs` | the only code that calls Birdeye; the key stays on the server |
