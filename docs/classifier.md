# Dead-token classifier

## v2: looser Probably and Maybe, and a fade-from-peak signal (8 Dec 2026, provisional; peak window one year)

| Dial position | Verdict | Rule |
|---|---|---|
| Definitely dead (default) | Dead | unchanged: under $5 traded in 30 days, under $1 in 24 hours, GeckoTerminal transaction score 0 |
| Probably dead | Probably dead | under $1,000 in 30 days and under $50 in 24 hours |
| Maybe dead | Unlikely to recover | under $5,000 in 30 days, or under $20,000 and down to 10% or less of its busiest week in the last year |

"Busiest week" is the highest 7-day average of daily volume over the last 365 days of CoinGecko's daily candles; the signal is the last 30 days' average daily volume divided by it. One page of candles covers about six months, so tokens older than that cost a second request (`src/volume.ts`). A token with under a week of candles has no peak to compare, so only the $5,000 rule can catch it.

### Evaluation

Against the same 107 labelled tokens (12 Keep, 63 Dead, 31 Not sure), with pool counts and 24-hour volume from 7 Dec, and daily volume and mint authorities read live on 8 Dec:

| Dial position | Keep flagged | Dead caught | Not sure flagged |
|---|---|---|---|
| Definitely dead | 0 | 25 | 1 |
| Probably dead | 0 | 39 | 3 |
| Maybe dead | 0 | 47 | 13 |

v1 caught 39 at Maybe dead; v2 catches that many at Probably dead. The fade-from-peak rule is what reaches memecoins that still trade about $15,000 a month but at 4–9% of their busiest week. On a second junk wallet, Maybe dead now selects 4 of its 6 tokens (v1: 1); of the other two, one trades $130,000 a month and one is blocked by the veto.

Of the 16 Dead tokens still missed at Maybe dead, 14 are blocked only by the mint-authority veto below, 1 has no CoinGecko pool data, and 1 still trades about $10,700 a month without having faded from its peak. 13 of the 31 Not-sure tokens are selected at Maybe dead, which is what that position is for (plus 1 unlabelled token).

**Window and thresholds compared** (volume from 8 Dec, labelled wallet, Maybe dead):

| Maybe rule | Keep | Dead | Not sure |
|---|---|---|---|
| under $20,000 and ≤10% of the busiest week in 6 months | 0 | 47 | 12 |
| under $20,000 and ≤10% in a year (chosen) | 0 | 47 | 13 |
| under $10,000 and ≤5% in a year | 0 | 46 | 11 |

Looking back a year only adds tokens whose busiest week was 7–12 months ago; most peaks in this wallet were within six months. The tighter $10,000 / 5% version drops two memecoins still trading about $15,000 a month at 4–9% of their peak, which the wallet's owner counts as maybe dead.

### Why these numbers

What other people call dead, from strictest to loosest:

- **CoinGecko** counts a token as dead once it has stopped trading on GeckoTerminal after at least one trade ([research, Jan 2026](https://www.coingecko.com/research/publications/how-many-cryptocurrencies-failed)): 53.2% of the tokens it tracked between July 2021 and the end of 2025. This is our Dead tier.
- **Dead-coin trackers** (Coinopsy, DeadCoins) call a coin abandoned after under $1,000 of volume in three months ([CoinMarketCap Academy](https://coinmarketcap.com/academy/article/what-are-dead-coins)). Our Probably tier asks for that much in one month, so it is looser.
- **Academic work** (Gandal, Hamrick, Moore and Vasek, [*The rise and fall of cryptocurrency coins and tokens*](https://par.nsf.gov/biblio/10302252), 2021, after Feder et al. 2018) calls a coin abandoned when a month's average daily volume falls to 1% of its peak, and resurrected if it climbs back over 10%. 71% of abandoned coins came back, so a fall from the peak alone is not enough: the Maybe tier uses 10% (Gandal's "resurrected" line) and also caps volume at $20,000 a month.
- **Rugs on Solana**: Solidus Labs found only 97,000 of 7 million pump.fun tokens kept $1,000 of liquidity ([2025 Rug Pull Report](https://www.soliduslabs.com/reports/solana-rug-pulls-pump-dumps-crypto-compliance)); Chainalysis flags a 90% price fall in the first week as a pump-and-dump sign. Those describe how a token died, not whether it is dead now, so they are not used.

Volume is the only signal used because it is the one every definition shares and CoinGecko returns it for every pool. Liquidity (pool reserves) is the next candidate: Solidus Labs' $1,000 line would add evidence for tokens whose pools are drained but still see bot trades.

### Mint-authority veto

Unchanged: a token whose issuer can still mint is not selected at any position. Stablecoins, staking receipts and vault tokens keep their mint authority and can go months without DEX volume while still being redeemable for their backing. Rug checkers (RugCheck, Solana Tracker) flag the same thing as a risk, because it lets a deployer print and dump. So the flag says "be careful", not "dead" or "alive", and it can only block a verdict.

In the labelled wallet it blocks 15 tokens labelled Dead, 13 of them not listed on CoinGecko. Narrowing the veto to CoinGecko-listed tokens would catch 10 to 12 more Dead tokens per position, but would select 3 Keeps: an unlisted euro stablecoin at Probably dead, and a vault token and a staking receipt (both untraded for months) at the strict default. Burning those destroys real value, so the veto stays at every position.

## v1: three tiers for the dial (8 Dec 2026, superseded)

The user picks how far to go. Each position includes the ones above it. Every tier needs CoinGecko pool data and is vetoed by an active mint authority.

| Dial position | Verdict | Rule |
|---|---|---|
| Definitely dead (default) | Dead | v0 below: under $5 traded in 30 days, under $1 in 24 hours, GeckoTerminal transaction score 0 |
| Probably dead | Probably dead | under $100 in 30 days and under $5 in 24 hours |
| Maybe dead | Unlikely to recover | under $500 in 30 days, or under $2,000 and falling to less than half its monthly average over 90 days |

Against the same 107 labelled tokens (12 Keep, 63 Dead, 31 Not sure):

| Dial position | Keep flagged | Dead caught | Not sure flagged |
|---|---|---|---|
| Definitely dead | 0 | 26 | 1 |
| Probably dead | 0 | 32 | 2 |
| Maybe dead | 0 | 39 | 5 |

The mint-authority veto keeps 13 Dead-labelled tokens out at every position: airdropped junk that never gave up its mint authority. Stablecoins, staking receipts and vault tokens keep theirs too, and two Keeps (a staking receipt and a vault token, untraded for 600+ days) are only saved by it. This is the biggest gap; more CoinGecko signals (categories, holder trends, launchpad origin) are the next thing to try. One wallet's labels are a small sample: the looser positions need testing on other wallets.

## v0 rule and evaluation

Evaluated 7 Dec 2026 against one hand-labelled junk wallet: 107 fungible tokens, labelled 12 Keep, 63 Dead, 31 Not sure, 1 blank.

### Rule v0

A token is **Dead** only when every one of these CoinGecko signals agrees:

1. CoinGecko has pool data for the token (`/onchain/networks/solana/tokens/{mint}/pools`).
2. Less than **$5** of DEX volume in the last 30 days (sum of daily candles from `/tokens/{mint}/ohlcv/day`).
3. Less than **$1** of volume in the last 24 hours, summed across all pools.
4. GeckoTerminal score's `transaction` component is **0** (`/tokens/{mint}/info`, `gt_score_details.transaction`).

**Veto (chain data, can only block a Dead verdict):** the mint still has an active mint authority (anything other than none or the System Program address). Protocol receipts, vault shares and stablecoins keep their mint authority. Memecoins almost never do.

Anything else is **Not classified**, with the reason shown: no CoinGecko data, still trading ($X in 30 days), or the issuer can still mint.

### Results

| Label | Classified Dead | Notes |
|---|---|---|
| Keep (12) | **0** | No false positives. Without the veto, 2 Keeps (an old staking receipt and a vault token, both untraded for 600+ days) would have been called Dead. |
| Dead (63) | 26 (41%) | Missed: 24 still trade $8–$11k a month (dust bots, slow bleed), 12 vetoed by mint authority, 1 has no CoinGecko data. |
| Not sure (31) | 1 | A Token-2022 token with $0 volume in 30 days. |

### What the data showed

- "Last trade" alone is unreliable. Dead tokens' last trades are often dust sells (11¢ and 22¢, seven seconds apart, from one wallet clearing out), and some listed tokens show same-second buy/sell pairs under 4¢ from bots. Volume over 30 days separates them; trade count does not.
- Being listed on CoinGecko does not mean alive: 14 of the 63 tokens labelled Dead are listed coins.
- CoinGecko prices go stale on dead pools. Two tokens priced at a few cents would sell for 1–2% of that. Always quote with Jupiter before showing "you'd get".
- Wallet PnL (`/onchain/wallets/{addr}/pnl`) works on Solana but only covers tokens the wallet actually bought or sold (15 of 87 priced tokens here), not airdrops.

### Money in this wallet (SOL at $61.21)

- Deposits locked in the 63 Dead-labelled token accounts: 0.094 SOL (about $5.74).
- What those tokens would sell for (Jupiter quotes): $1.68 (CoinGecko values them at $2.33).
- Tokens the v0 rule calls Dead and Jupiter can sell: 24, worth $1.10. Three more have no route at all.

Data provided by CoinGecko.
