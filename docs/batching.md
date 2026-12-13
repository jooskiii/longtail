# Selling a whole wallet with one approval: simulation results

> The lab and test pages used below (`/lab.html`, `/execute.html`) were removed on 8 Dec 2026, once the main app took over the flow. They are in the git history before that date.

Tested 7 Dec 2026 on the lab page (`/lab.html`), which packs and simulates transactions but never connects a wallet, signs or sends. Input: the 63 tokens hand-labelled Dead in one real junk wallet (57 with a Jupiter route, 6 without).

## How a packed transaction is built

One v0 transaction per group of tokens, in this order:

1. Compute budget (limit and price).
2. Every sale's setup, deduplicated (one wrapped-SOL account for the whole transaction).
3. The Jupiter swaps, each selling a token's full balance for SOL.
4. Burns: tokens with no route, plus anything a sale left behind.
5. Close every emptied token account, deposit to the owner's own wallet.
6. Unwrap the SOL once.

Groups are filled first-fit against 64 accounts and 1.4M compute units per transaction, and a size cap of **950 bytes**, well under Solana's 1,232 (see "Phantom's red warning" below for why). Every transaction also sets explicit compute and loaded-account-data limits from simulation, and is simulated again with a fresh blockhash just before the wallet sees it; anything that fails is left out.

Only Jupiter, SPL Token, Token-2022, Compute Budget and the associated-token-account setup Jupiter emits are used. No approve, delegate, transfer or set-authority.

## Results

| Scenario | Actions | Transactions | Per transaction | Simulation |
|---|---|---|---|---|
| Sell everything sellable, burn the rest | 57 sales + 6 burns | **20** | 2–4 sales (avg 2.85) | 20 of 20 pass |
| Burn everything | 63 burns | **6** | 11 | 6 of 6 pass |

- **Size is the binding limit**: packed sale transactions came out at 1,153–1,231 of 1,232 bytes, while using only 23–48 of 64 accounts and at most 272k of 1.4M compute units.
- **Sales can leave dust**: 2 of 57 routes (a FluxBeam pool and a Raydium two-hop) sold slightly less than the full balance, which makes the close fail and takes the rest of its transaction down. Fix: simulate each transaction once with sold accounts left open, read the leftover, then burn exactly that before closing. After the fix, all 20 pass.
- **Value**: sales return 0.0276 SOL on top of the 0.0938 SOL in deposits (0.121 SOL total vs 0.094 SOL for burning everything).

## Real wallet test (Phantom, 7 Dec 2026)

Page: `/execute.html`. One `signAndSendAllTransactions` call per approval.

**Batch size (do-nothing transactions):**

| Transactions in one approval | Phantom |
|---|---|
| 20 | Simulates fine. Shows the network fee (0.0001 SOL) and a "domain is new" notice. Approves and sends. |
| 25, 50, 100, 200 | "Failed to simulate the results of this request", with only "Confirm (unsafe)" offered. |

So pristine caps each approval at **20 transactions** (`MAX_TXS_PER_APPROVAL`), and splits bigger cleanups into several approvals, each rebuilt with a fresh blockhash right before it is shown. The cap sits between 20 and 24. Phantom's docs don't state a number, so it was measured here and may change.

**Real cleanup:** 9 tokens (8 sold, 1 burned, 1 sale leftover burned) packed into 4 transactions. Prepared in 28 s, approved once in 15 s, all 4 finalized, all 9 token accounts closed on-chain. Expected return: 0.0159 SOL from sales + 0.0134 SOL of deposits, minus about 0.00003 SOL in fees. Phantom showed its red "This dApp could be malicious" warning, which was clicked through (see next section).

**Larger cleanup:** 71 tokens in 17 transactions (two more failed simulation and were left out), one approval. Phantom showed the red warning; after 117 s on the warning screens it returned no signatures, so nothing was sent and nothing was spent.

## Phantom's red warning: transactions packed to the limit

Phantom shows "This dApp could be malicious" when it can't predict a transaction's outcome. With sign-only requests it shows a full "Request blocked" screen first. It is not about the domain: empty transactions got only the yellow "domain is new" notice on both longtail.jooski.fun and the workers.dev address, while every cleanup transaction was flagged.

Probe transactions that change one thing at a time (test page, sign only, nothing sent):

| Probe | Bytes | Phantom |
|---|---|---|
| Empty, with and without the loaded-data limit | 188–196 | yellow only |
| 1 burn | 314 | yellow only |
| 1 sale (with/without data limit, with/without the close) | 569–577 | yellow only |
| 1 sale through 2 pools | 743 | yellow only |
| 2 sales together | 746 | yellow only |
| 3, 6, 7, 8 burns | 486–916 | yellow only |
| Sale + burns packed under 850 / 950 / 1,050 | 835 / 921 / 983 | yellow only |
| 9, 10, 11 burns | 1,002 / 1,088 / 1,174 | **red** |
| Largest planned transactions (sales + burns) | 1,177 / 1,231 | **red** |

Same number of closed accounts (6) was fine at 744 bytes and red at 1,177, so size, not content, is the trigger. Phantom appends Lighthouse assertion instructions to transactions it protects, and those need room; Phantom's docs advise splitting transactions that approach the size limit. The threshold sits between 983 and 1,002 bytes, so pristine packs to **950 bytes** (`WALLET_SAFE_TX_BYTES`). A sale that can't fit under that on its own is burned instead.

Cost, measured on the same 70 tokens in the lab: **28 transactions** under the cap (was 19 at the full size), all passing simulation, largest 948 bytes; 43 sold and 27 burned, of which 4 were sales too big to fit and burned instead. That cost about 0.0005 SOL of sale value (0.0228 SOL from sales vs 0.0232) on top of 0.104 SOL of deposits returned. 28 transactions means 2 approvals instead of 1. Transaction v1 (4,096 bytes), which Phantom recommends where the signer supports it, would give the room back.

### Batches of real transactions are flagged

With every transaction under the cap, a sign-only batch of the first N planned transactions (nothing sent):

| Batch | Phantom |
|---|---|
| 20 empty transactions | yellow only |
| 1 real transaction (7 burns, 876 bytes) | yellow only |
| 2, 4, 8, 12, 16, 20 real transactions (largest 916–947 bytes) | **red** |

Two burn-only transactions that are each clean alone are flagged together. So Phantom flags any multi-transaction request whose transactions change state, which is the one-approval design itself. Phantom's dApp review settled it: once the domain was reviewed (December 2026), the same batched approval showed a clean prompt. Still to check: other wallets.

### Full real cleanup under the cap (7 Dec 2026, warnings clicked through)

| Run | Tokens | Transactions | Approvals | Result |
|---|---|---|---|---|
| 1 | 18 sent of 73 planned | 8 of 20 signed | 1 | 8 finalized; the RPC provider then rate-limited `sendTransaction` and the page stopped (fixed: paced sends with retry, a failure no longer stops the run, unsent transactions can be retried) |
| 2 | 53 (32 sold, 21 burned) | 20 | 1 | All 20 sent and finalized. Phantom approval 8.6 s (warning screens clicked through), all sent and confirmed about 23 s after the request |

Together: 71 Dead-labelled tokens cleaned and their accounts closed; the wallet's SOL rose by about 0.138 SOL.

## Preparation speed

Before 8 Dec, preparing took 210–295 s for 53–73 tokens: one Jupiter route request every 3.2 s (our own 20/min swap limiter), then every simulation one at a time. Jupiter's free tier allows 1 request per second per organisation.

Now: route requests go out 4 at a time and fall back to one per ~1.05 s after a 429; tokens CoinGecko values under $0.0005 skip the route request and are burned; simulations run 3 at a time. Measured in the lab on 27 tokens: routes 28.6 s (about 1.06 s each, Jupiter's ceiling), planning plus final simulation 0.9 s. A 70-token cleanup should prepare in roughly a minute instead of five.

Further speed needs either a paid Jupiter tier or fetching routes in the background while the user reviews their tokens.

## Failures the planner now absorbs

- **A broken sale route** (one Jupiter route failed on-chain even alone) used to fail its whole transaction. Every token from a failed transaction is now simulated on its own; a sale that still fails is burned instead, and the rest is repacked.
- **Token-2022 withheld transfer fees** block closing an account. The account's withheld fees (owed to the token's fee authority, never the owner's balance) are moved to the mint with Token-2022's permissionless HarvestWithheldTokensToMint before the close.
- **Price moves between preparing and approving** (e.g. a Raydium CLMM slippage error): caught by the final simulation, that transaction is left out.

## Still to confirm

- Whether `signAndSendAllTransactions` flags a batch of capped real transactions the way sign-only requests do.
- Whether other wallets (Solflare, Backpack) flag batches.
- Preparation speed: fetching 57 routes took several minutes because of our 20-per-minute swap limit and Jupiter's 1-request-per-second free key. Asking Jupiter once per token at its default route size (instead of trying a small route first) halves the calls.
- Transaction v1 (4,096 bytes) would give back the room the 950-byte cap costs, in wallets that support it.
