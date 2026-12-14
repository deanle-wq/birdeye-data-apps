# Birdeye Replayer (app folder)

Replay any Solana token's chart with big trades, smart money, KOLs, snipers and the dev marked, or one wallet's trades on one token with an audited PnL. Full description: [../README.md](../README.md).

```bash
cp .env.example .env        # then put your key after BIRDEYE_API_KEY=
npm install
npm run dev                 # http://127.0.0.1:3180
npm test                    # tests that need a key are skipped without one
```

Node 20 or newer.

| Path | What it is |
|---|---|
| `src/app/api/` | the server routes |
| `src/server/birdeye/client.ts` | the only code that calls Birdeye; the key stays on the server |
| `src/lib/inputs.ts` | reads the link, the form and the presets |
| `presets/` | one file per ready-made example |
