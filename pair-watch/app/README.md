# Pair Watch (app folder)

Every coin launched against one quote token on Solana, sorted into themes by name, with copies, volume, market cap and holders. Full description: [../README.md](../README.md).

```bash
cp .env.example .env        # then put your key after BIRDEYE_API_KEY=
npm run dev                 # http://127.0.0.1:3000
npm test                    # tests that need a key are skipped without one
```

Node 20 or newer. No `npm install`: there are no packages to install.

| Path | What it is |
|---|---|
| `index.html`, `app.js`, `styles.css` | the page |
| `inputs.js` | reads the link, the form and the presets |
| `api/` | the server routes |
| `api/_lib/birdeye.mjs` | the only code that calls Birdeye; the key stays on the server |
| `presets/` | one file per ready-made example |
