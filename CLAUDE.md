# Notes for coding agents

Solana wallet cleaner for the CoinGecko × Superteam hackathon (deadline 15 Dec 2026, 23:59 UTC). React SPA + Cloudflare Worker proxy in one deploy (Vite + `@cloudflare/vite-plugin`).

- `src/`: browser app. Calls only our own `/api/*`.
- `worker/`: the proxy. Holds COINGECKO_API_KEY, JUPITER_API_KEY, SOLANA_RPC_URL.
- `docs/DEPLOY.md`: one-time setup runbook.

Two jobs: rug removal (dead tokens, `src/classify.ts`) and dumping memecoins (tagged: CoinGecko's categories and GeckoTerminal's launchpad data, `src/memes.ts`; untagged: tokens with none of that whose trading has died or is dying, by the autopsy; no data at all means left alone).

Scope: fungible tokens only. NFTs (0 decimals, supply 1) and collectibles (0 decimals, supply > 1, no CoinGecko data) are counted and set aside, never classified or cleaned up. Rules live in `src/scope.ts`.

## Commands

- `npm run dev`: local dev, reads `.env`.
- `npm run check`: tests, typecheck, build, dry-run deploy. Run this before every commit.
- `npm run deploy`: build and deploy (needs `wrangler login`).
- `npx wrangler types`: rerun after changing `wrangler.jsonc`.

## Hard rules

1. Never read, commit or print API keys. `.claude/settings.json` blocks reading `.env` and `.dev.vars`; don't work around it (no `cat .env`). Never prefix them with `VITE_`, because that ships them to the browser.
2. Every new upstream call gets its own allowlisted route in `worker/index.ts`, with inputs checked by `worker/validate.ts`. No pass-through of arbitrary paths, methods or query strings.
3. Junk-token metadata (names, symbols, images, URIs) is untrusted. Render it as text and never as a link.
4. Read-only by default. Transactions are built in the browser and only use the SPL Token, Token-2022, Compute Budget and Jupiter programs. Every close sends rent to the user's own wallet. No approve, delegate or set-authority instructions, and no transfers to other addresses.
5. Every verdict needs positive evidence from several CoinGecko signals. Three tiers, chosen with the user's dial: "Dead" (the default, "Definitely dead"), then "Probably dead" and "Unlikely to recover" (provisional, more prone to false positives). Missing data means "Not classified", never any of these. Other sources (chain data such as mint authority) can veto a verdict but never create one. Rules and thresholds live in `src/classify.ts`.
6. Show "Data provided by CoinGecko" wherever CoinGecko data appears.
