# Dead-token classifier: v0 rule and evaluation

Evaluated 7 Dec 2026 against one hand-labelled junk wallet: 107 fungible tokens, labelled 12 Keep, 63 Dead, 31 Not sure, 1 blank.

## Rule v0

A token is **Dead** only when every one of these CoinGecko signals agrees:

1. CoinGecko has pool data for the token (`/onchain/networks/solana/tokens/{mint}/pools`).
2. Less than **$5** of DEX volume in the last 30 days (sum of daily candles from `/tokens/{mint}/ohlcv/day`).
3. Less than **$1** of volume in the last 24 hours, summed across all pools.
4. GeckoTerminal score's `transaction` component is **0** (`/tokens/{mint}/info`, `gt_score_details.transaction`).

**Veto (chain data, can only block a Dead verdict):** the mint still has an active mint authority (anything other than none or the System Program address). Protocol receipts, vault shares and stablecoins keep their mint authority. Memecoins almost never do.

Anything else is **Not classified**, with the reason shown: no CoinGecko data, still trading ($X in 30 days), or the issuer can still mint.

## Results

| Label | Classified Dead | Notes |
|---|---|---|
| Keep (12) | **0** | No false positives. Without the veto, 2 Keeps (an old staking receipt and a vault token, both untraded for 600+ days) would have been called Dead. |
| Dead (63) | 26 (41%) | Missed: 24 still trade $8–$11k a month (dust bots, slow bleed), 12 vetoed by mint authority, 1 has no CoinGecko data. |
| Not sure (31) | 1 | A Token-2022 token with $0 volume in 30 days. |

## What the data showed

- "Last trade" alone is unreliable. Dead tokens' last trades are often dust sells (11¢ and 22¢, seven seconds apart, from one wallet clearing out), and some listed tokens show same-second buy/sell pairs under 4¢ from bots. Volume over 30 days separates them; trade count does not.
- Being listed on CoinGecko does not mean alive: 14 of the 63 tokens labelled Dead are listed coins.
- CoinGecko prices go stale on dead pools. Two tokens priced at a few cents would sell for 1–2% of that. Always quote with Jupiter before showing "you'd get".
- Wallet PnL (`/onchain/wallets/{addr}/pnl`) works on Solana but only covers tokens the wallet actually bought or sold (15 of 87 priced tokens here), not airdrops.

## Money in this wallet (SOL at $61.21)

- Deposits locked in the 63 Dead-labelled token accounts: 0.094 SOL (about $5.74).
- What those tokens would sell for (Jupiter quotes): $1.68 (CoinGecko values them at $2.33).
- Tokens the v0 rule calls Dead and Jupiter can sell: 24, worth $1.10. Three more have no route at all.

Data provided by CoinGecko.
