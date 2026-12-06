# longtail

Find the dead tokens in a Solana wallet, see the evidence for each verdict, and get the locked SOL back.

Built for the **CoinGecko API × Superteam Long Tail hackathon** (December 2026).

- **Live app:** https://longtail.jooski.fun _(going live this week)_
- **Demo video (≤ 3 min):** _TBD_
- **Track:** _Consumer (or Analytics: decided at submission)_

> Status: early build. The proxy, the read-only wallet scan and the account/rent summary work. The dead/alive classifier, per-token autopsy view, reclassify and cleanup flow are in progress.

## Screenshots

_Add 2–4 screenshots or GIFs here before submitting._

## What it does

1. **Scan any address (read-only).** No wallet connection needed. Lists every fungible token account, empty ones included, with the SOL deposit each one holds. NFTs (0 decimals, supply of 1) and 0-decimal collectibles CoinGecko has no data on are counted and set aside: longtail covers fungible tokens only.
2. **Verdict per token** _(in progress)_. Each token is classed as Keep, Dead (sellable), Dead (unsellable), Empty, Not classified or Hazard. A token is only called Dead with positive evidence from several independent CoinGecko signals. Missing data never counts as evidence.
3. **Autopsy on demand** _(in progress)_. Expand a row to see the evidence: when it launched, its peak and drawdown, liquidity history, holder count over time, the last real trade, security flags and your own PnL. Every number cites its source and timestamp.
4. **Reclassify** _(in progress)_. Move any token to Keep; kept tokens are never offered for cleanup.
5. **Clean up** _(in progress)_. Connect a wallet to sell dead tokens that still have liquidity into SOL, burn the unsellable ones and close their accounts to recover the deposits. Every transaction is simulated and explained in plain English before your wallet asks you to sign.

## How CoinGecko API is used

All calls go through the Worker in `worker/`, which holds the key server-side. Data is attributed wherever it's shown ("Data provided by CoinGecko").

| Endpoint | Used for |
|---|---|
| `GET /onchain/wallets/{address}/balances?networks=solana` | Triage: price, value, total pool reserves and `coingecko_coin_id` for every holding, up to 100 per call |
| `GET /onchain/wallets/{address}/pnl?networks=solana` | What you paid against what's left, per token _(Solana support to be confirmed)_ |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Mint and freeze authority, honeypot flag, GT score and verification, holder distribution, launchpad graduation |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Birth date (pool creation), main pool, current reserves and recent activity |
| `GET /onchain/networks/solana/tokens/{mint}/ohlcv/{day\|hour}` | Peak, drawdown, last day with real volume |
| `GET /onchain/networks/solana/tokens/{mint}/holders_chart` | Holder count over time |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders` | Concentration today |
| `GET /onchain/networks/solana/tokens/{mint}/trades/range` | Last sign of life |
| `GET /onchain/networks/solana/pools/{pool}/liquidity_events` | When liquidity was removed (PumpSwap and Meteora DAMM v2 pools, from May 2026) |

## How Solana is used

- **Onchain reads:** `getTokenAccountsByOwner` for both the SPL Token and Token-2022 programs gives the authoritative account list, the exact lamports each account holds and whether it is frozen.
- **Wallet connection** _(in progress)_: standard Solana wallets via Wallet Standard.
- **Transactions** _(in progress)_: built in the browser, never on a server. Swaps use Jupiter's `/swap/v2/build` instructions (output fixed to SOL), followed by `closeAccount` in the same transaction; unsellable tokens are burned and their accounts closed in batches. Only the Token, Token-2022, Compute Budget and Jupiter programs are ever used, and every refunded deposit goes to the user's own wallet.

## Security model

- API keys exist only as Cloudflare secrets (production) or in a git-ignored `.env` (local). The browser bundle contains no keys.
- The proxy is not a general relay: each route is allowlisted, every address is checked to be a 32-byte base58 key, numbers are range-checked, RPC methods are allowlisted and requests from other sites are refused.
- Per-IP rate limits (120 requests/min; 20/min for swap quotes) keep API quotas from being drained.
- Token names, images and links from junk tokens are untrusted. They are shown as plain text and never rendered as links.
- Read-only by default. Connecting a wallet is only needed for cleanup.

## Run it locally

Requires Node 22.6+ and npm.

```bash
git clone https://github.com/jooskiii/longtail.git
cd longtail
npm install
cp .env.example .env   # then fill in the three values
npm run dev            # http://localhost:5173
```

You need a CoinGecko API key on the Analyst plan or above (the wallet, holders and OHLCV endpoints aren't available on Demo), a Jupiter API key from https://developers.jup.ag/portal, and a Solana mainnet RPC URL.

`npm run check` runs the tests, type-checks, builds and does a dry-run deploy.

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md). In short: `npx wrangler login`, `npm run deploy`, then `npx wrangler secret put` for each of the three secrets.

## Built during the hackathon

This is a new project. All code in this repository was written during the hackathon, from December 2026.

## Attribution

Market and onchain token data: [CoinGecko API](https://www.coingecko.com/en/api/). Swap routing: [Jupiter](https://jup.ag).
