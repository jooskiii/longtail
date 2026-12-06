// longtail covers fungible tokens only. NFTs and 0-decimal collectibles are
// counted and set aside, never classified or cleaned up.

export interface ScopedAccount {
  mint: string;
  decimals: number;
  amountRaw: string;
}

export type Scope = "fungible" | "nft" | "collectible";

/**
 * - Any token with decimals is fungible.
 * - 0 decimals and a total supply of exactly 1: an NFT.
 * - 0 decimals and a larger supply (editions, game items, airdropped
 *   "fungible assets"): a collectible, unless CoinGecko has any data on the
 *   mint, in which case it's treated as a fungible token.
 *
 * `supplies` maps mint -> total supply as read from chain. If a supply is
 * missing, fall back to the account itself: holding exactly 1 counts as an NFT.
 * `coingeckoKnown` is the set of mints CoinGecko returned any name, price,
 * pool or coin id for; pass null if CoinGecko couldn't be reached, and
 * 0-decimal tokens with supply > 1 then stay in scope rather than being hidden.
 */
export function scopeOf(
  account: ScopedAccount,
  supplies: ReadonlyMap<string, string>,
  coingeckoKnown: ReadonlySet<string> | null,
): Scope {
  if (account.decimals !== 0) return "fungible";
  const supply = supplies.get(account.mint);
  if (supply === "1") return "nft";
  if (supply === undefined && account.amountRaw === "1") return "nft";
  if (coingeckoKnown === null || coingeckoKnown.has(account.mint)) return "fungible";
  return "collectible";
}

export function splitByScope<T extends ScopedAccount>(
  accounts: T[],
  supplies: ReadonlyMap<string, string>,
  coingeckoKnown: ReadonlySet<string> | null,
): Record<Scope, T[]> {
  const out: Record<Scope, T[]> = { fungible: [], nft: [], collectible: [] };
  for (const a of accounts) out[scopeOf(a, supplies, coingeckoKnown)].push(a);
  return out;
}
