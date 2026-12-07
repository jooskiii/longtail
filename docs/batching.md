# Selling a whole wallet with one approval: simulation results

Tested 7 Dec 2026 on the lab page (`/lab.html`), which packs and simulates transactions but never connects a wallet, signs or sends. Input: the 63 tokens hand-labelled Dead in one real junk wallet (57 with a Jupiter route, 6 without).

## How a packed transaction is built

One v0 transaction per group of tokens, in this order:

1. Compute budget (limit and price).
2. Every sale's setup, deduplicated (one wrapped-SOL account for the whole transaction).
3. The Jupiter swaps, each selling a token's full balance for SOL.
4. Burns: tokens with no route, plus anything a sale left behind.
5. Close every emptied token account, deposit to the owner's own wallet.
6. Unwrap the SOL once.

Groups are filled first-fit against Solana's limits: 1,232 bytes and 64 accounts per transaction, and 1.4M compute units.

Only Jupiter, SPL Token, Token-2022, Compute Budget and the associated-token-account setup Jupiter emits are used. No approve, delegate, transfer or set-authority.

## Results

| Scenario | Actions | Transactions | Per transaction | Simulation |
|---|---|---|---|---|
| Sell everything sellable, burn the rest | 57 sales + 6 burns | **20** | 2–4 sales (avg 2.85) | 20 of 20 pass |
| Burn everything | 63 burns | **6** | 11 | 6 of 6 pass |

- **Size is the binding limit**: packed sale transactions came out at 1,153–1,231 of 1,232 bytes, while using only 23–48 of 64 accounts and at most 272k of 1.4M compute units.
- **Sales can leave dust**: 2 of 57 routes (a FluxBeam pool and a Raydium two-hop) sold slightly less than the full balance, which makes the close fail and takes the rest of its transaction down. Fix: simulate each transaction once with sold accounts left open, read the leftover, then burn exactly that before closing. After the fix, all 20 pass.
- **Value**: sales return 0.0276 SOL on top of the 0.0938 SOL in deposits (0.121 SOL total vs 0.094 SOL for burning everything).

## Still to confirm with a real wallet

- That Phantom (and the Wallet Standard multi-input `signAndSendTransaction`) shows ~20 transactions as one approval, any batch-size cap, and how its warnings look.
- Timing: all transactions are built right before the approval prompt; one that expires is rebuilt.
- Preparation speed: fetching 57 routes took several minutes because of our 20-per-minute swap limit and Jupiter's 1-request-per-second free key. Asking Jupiter once per token at its default route size (instead of trying a small route first) halves the calls.
- Transaction v1 (4,096 bytes) would roughly triple sales per transaction once wallets support it.
