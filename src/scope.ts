// longtail covers fungible tokens only. NFTs are counted and set aside.

export interface ScopedAccount {
  mint: string;
  decimals: number;
  amountRaw: string;
}

/**
 * An account is treated as an NFT when its mint has 0 decimals and a total
 * supply of exactly 1. If the supply couldn't be read, fall back to what the
 * account itself shows: 0 decimals and a balance of exactly 1.
 */
export function isNft(account: ScopedAccount, supplies: ReadonlyMap<string, string>): boolean {
  if (account.decimals !== 0) return false;
  const supply = supplies.get(account.mint);
  if (supply !== undefined) return supply === "1";
  return account.amountRaw === "1";
}

export function splitByScope<T extends ScopedAccount>(
  accounts: T[],
  supplies: ReadonlyMap<string, string>,
): { fungible: T[]; nfts: T[] } {
  const fungible: T[] = [];
  const nfts: T[] = [];
  for (const a of accounts) (isNft(a, supplies) ? nfts : fungible).push(a);
  return { fungible, nfts };
}
