# pristine

Clear the dead tokens, or every memecoin, out of a Solana wallet, see the evidence for each token, and take back the SOL locked in them, in one wallet approval for most wallets.

Built for the **CoinGecko API × Superteam Long Tail hackathon** (December 2026).

- **Live app:** https://pristine.jooski.fun (formerly longtail.jooski.fun, which redirects). The code still calls itself longtail in places: the repository and the Cloudflare Worker kept that name.
- **Demo video (≤ 3 min):** _TBD_
- **Track:** _decided at submission_

> Status: two jobs, rug removal and dumping memecoins. Rug removal works end to end and has cleaned real wallets; dumping memecoins is new and uses the same planner. Phantom is the only wallet supported so far.

## Screenshots

_Add 2–4 screenshots or GIFs here before submitting._

## What it does

The page shows one stage at a time: when a stage is done it fades out and the next rises in, with a step indicator above.

1. **Connect Phantom**, or look at any wallet address read-only (everything works except approving). The autopsy starts straight away.
2. **Prepare.** pristine reads every token account, asks CoinGecko about each token, runs an autopsy on it and checks its categories, with a progress bar. NFTs and 0-decimal collectibles are counted and left alone: pristine covers fungible tokens only.
3. **Choose and review**, one stage. Pick one of two jobs:
   - **Rug removal** takes only the tokens the autopsy finds dead. A three-position dial sets how sure it has to be: **Definitely dead**, **Probably dead** or **Maybe dead**. Each position shows how many tokens it selects, and an "i" beside it gives the exact thresholds.
   - **Dump memecoins** takes every memecoin, dead or still trading. Its own dial adds more: **Just memecoins**, **+ dead tokens** (the autopsy's Dead and Probably dead) or **+ dying tokens** (Unlikely to recover too, where it starts). A token is a memecoin when CoinGecko lists it under a category with "meme" in the name, when GeckoTerminal puts it in a meme, animal or Pump.fun category, or when GeckoTerminal tracks it as a launchpad token (pump.fun and the like: most small memecoins, and the ones least likely to have a category). Small dead memecoins often have no data left at all, which is why the dial can add dead tokens; the review labels each token as a memecoin or as dead. Rules: `src/memes.ts`.

   Below, a dropdown lists only the selected tokens, each with the evidence for it, CoinGecko's value and what Jupiter will actually pay for it. Untick anything you want to keep. Prices load in the background while you read. A second list shows every token that wasn't selected and why. Empty token accounts are closed for their deposits too.
4. **Confirm.** pristine plans and simulates every transaction, then shows what will be sold, burned and closed, how many approvals Phantom will ask for, roughly how long it takes and how much SOL comes back.
5. **Clean up.** Approve in Phantom; a progress bar follows each transaction to confirmation, and a receipt lists every token with its Solscan link and your balance change. Anything that didn't go through can be retried.

**Several wallets.** `/scan` scans up to ten wallets at once, with a row and a total for each figure of the shareable scan below. To clean them, connect the first; when it's done, switch account in Phantom and the next is prepared straight away, with a running total for the visit.

**The counter.** The first page shows wallets cleaned, SOL taken back and the average per wallet. When a cleanup confirms, the browser sends its transaction signatures to the Worker, which fetches each one from the chain and counts it only if it is a successful transaction signed by one wallet, uses only the programs pristine builds with, closes at least one token account back into that wallet, and was made in the last hour (or during the first days, before the counter existed). The totals live in one SQLite-backed Durable Object; only the totals are ever served.

## The autopsy

Every verdict needs positive evidence from several CoinGecko signals. Missing data means "Not classified", never dead. Chain data can veto a verdict but never create one: a token whose issuer can still mint is never selected, because stablecoins, staking receipts and vault tokens look like that.

| Dial position | Verdict | Rule |
|---|---|---|
| Definitely dead (default) | Dead | under $5 traded in 30 days, under $1 in 24 hours, GeckoTerminal transaction score 0 |
| Probably dead | Probably dead | under $1,000 in 30 days and under $50 in 24 hours |
| Maybe dead | Unlikely to recover | under $5,000 in 30 days, or under $20,000 and down to 10% or less of its busiest week in the last year |

The thresholds follow published definitions of a dead coin: dead-coin trackers' "under $1,000 of volume in three months", and Gandal et al.'s "abandoned" coin, whose average daily volume has fallen to 1% of its peak. The two looser positions are provisional. Rules, sources and the evaluation against a hand-labelled wallet: [docs/classifier.md](docs/classifier.md).

The review also puts CoinGecko's listed value next to Jupiter's live sale price. Dead pools keep their last traded price, so a token CoinGecko values at a few cents can have no buyer at all; pristine flags the gap.

## Cleaning up in as few approvals as possible

- Tokens with a buyer are sold to SOL through Jupiter. Tokens without one are burned. Either way the token account is closed and its deposit (about 0.002 SOL) returns to the user's own wallet.
- Many tokens are packed into each transaction, and up to 20 transactions go into one approval. Phantom adds its own safety checks to each transaction and warns when there's no room for them, so transactions are kept under 950 bytes (Phantom flagged everything from about 1,000).
- Every transaction is simulated while planning and again just before signing; anything that would fail is left out. A token whose sale fails is only burned if it was worth under 0.001 SOL; otherwise it's kept and reported.
- Transactions without a sale go first, so a wallet with almost no SOL gets deposits back before any sale needs some.
- Tested on a real junk wallet: 71 dead tokens cleaned in 2 approvals, every account closed, about 0.138 SOL recovered. Phantom currently shows a warning on any request that batches several transactions; a review with Phantom is under way. Details: [docs/batching.md](docs/batching.md).

## Shareable scan

`/scan/<wallet>` is a quick, read-only scan that anyone can open or share. Pasted into X, Telegram or Discord, the link's preview carries the numbers.

- **Memecoins:** tokens in a CoinGecko "Meme" category (GeckoTerminal's categories for unlisted tokens worth a dollar or more), and what they'd sell for: each sold into its CoinGecko liquidity (`total_reserve_in_usd`) as if it were one constant-product pool.
- **No real market:** tokens with under $1,000 of liquidity, and the SOL locked in their accounts. This is broader than the autopsy's Dead verdicts, which come from trading history.

It runs in one Worker call so it fits Cloudflare's free plan: one RPC batch, the wallet balances and day-cached category lookups. Scans are cached for 10 minutes; new ones are limited to 10 a minute per visitor. Each card links to its job on the main page (`/?wallet=<wallet>` for dead tokens, `&mode=memes` for memecoins), which looks at the wallet read-only and starts preparing.

## How CoinGecko API is used

All calls go through the Worker in `worker/`, which holds the key server-side. Data is attributed wherever it's shown ("Data provided by CoinGecko").

| Endpoint | Used for |
|---|---|
| `GET /onchain/wallets/{address}/balances?networks=solana` | Names, symbols, values and listed-coin ids for every holding, and the SOL price |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Whether the token has pools, and its 24-hour volume across them |
| `GET /onchain/networks/solana/tokens/{mint}/ohlcv/day` | Volume over the last 30 and 90 days |
| `GET /onchain/networks/solana/tokens/{mint}/info` | GeckoTerminal score's transaction component, for the Dead verdict; GeckoTerminal categories for unlisted memecoins |
| `GET /coins/{id}` | A listed coin's categories, to find memecoins (served trimmed to just the categories by `/api/coin/{id}/categories`) |

The Worker also allowlists the holders chart, top holders, trades, liquidity events and wallet PnL endpoints, used in research and planned for a deeper per-token autopsy view.

## How Solana is used

- **Reads:** `getTokenAccountsByOwner` (SPL Token and Token-2022) for the account list, balances, deposits and frozen state; `getMultipleAccounts` for each mint's supply and mint authority; `simulateTransaction` to plan and check every transaction; `getTransaction`, in the Worker only, to check a cleanup before the counter counts it.
- **Transactions:** v0 transactions built in the browser, never on a server. Sales use Jupiter's `/swap/v2/build` instructions with SOL as the output. Burns and closes use the SPL Token and Token-2022 programs; Token-2022 accounts holding withheld transfer fees get a permissionless `HarvestWithheldTokensToMint` before closing. Compute and loaded-data limits are set from simulation. Signed transactions are submitted through our RPC proxy with preflight checks.
- **Programs:** only Compute Budget, SPL Token, Token-2022, Associated Token Account (Jupiter's wrapped-SOL setup) and Jupiter. No approve, delegate or set-authority instructions, no transfers to other addresses, and every close refunds to the user's own wallet.

## Security model

- API keys exist only as Cloudflare secrets (production) or in a git-ignored `.env` (local). The browser bundle contains no keys.
- The proxy is not a general relay: each route is allowlisted, every address is checked to be a 32-byte base58 key, numbers are range-checked, RPC methods are allowlisted and requests from other sites are refused.
- Per-IP rate limits (240 requests/min; 60/min for Jupiter routes, Jupiter's own free-tier limit) keep API quotas from being drained.
- Token names, images and links from junk tokens are untrusted. They are shown as plain text and never rendered as links.
- Read-only by default. Nothing is signed without the user's approval in their wallet.

## Run it locally

Requires Node 22.6+ and npm.

```bash
git clone https://github.com/jooskiii/longtail.git
cd longtail
npm install
cp .env.example .env   # then fill in the three values
npm run dev            # http://localhost:5173
```

You need a CoinGecko API key on the Analyst plan or above (the wallet and OHLCV endpoints aren't available on Demo), a Jupiter API key from https://developers.jup.ag/portal, and a Solana mainnet RPC URL.

`npm run check` runs the tests, type-checks, builds and does a dry-run deploy.

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md). In short: `npx wrangler login`, `npm run deploy`, then `npx wrangler secret put` for each of the three secrets. Pushes to `main` also deploy through Cloudflare Workers Builds.

## Built during the hackathon

This is a new project. All code in this repository was written during the hackathon, from December 2026.

## Attribution

Market and onchain token data: [CoinGecko API](https://www.coingecko.com/en/api/). Swap routing: [Jupiter](https://jup.ag).
