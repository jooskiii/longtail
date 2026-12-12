// Which tokens are memecoins, by CoinGecko's own categories. Used by "Dump memecoins"
// on the main page and by the scan (worker/scan.ts), so both count the same tokens.
//
// A token CoinGecko lists as a coin is judged on that coin's categories (any with
// "meme" in the name). A token it doesn't list is judged on GeckoTerminal's
// categories for the token. No category data means "not a memecoin": the option
// only ever takes tokens with positive evidence. Pure; the lookups are in src/signals.ts.
/** GeckoTerminal category ids that mark a token as a memecoin. */
export const MEME_GT_CATEGORIES = new Set(["meme", "memes", "dog", "cat", "frog", "animal", "with-something", "pepe", "pump-fun"]);

export const isMemeCategory = (name: unknown): name is string => typeof name === "string" && /meme/i.test(name);

/** The evidence for one token: null when CoinGecko has no category data for it. */
export interface MemeEvidence {
  meme: boolean;
  /** Where the categories came from, and the matching ones, e.g. "CoinGecko: Meme, Solana Meme". */
  because: string;
}

export function fromCoinCategories(categories: unknown[]): MemeEvidence {
  const hits = categories.filter(isMemeCategory);
  return hits.length
    ? { meme: true, because: `CoinGecko lists it under ${hits.join(", ")}` }
    : { meme: false, because: "Not in a meme category on CoinGecko" };
}

export function fromGtCategories(ids: unknown[], names: unknown[] = []): MemeEvidence {
  const hits = ids.filter((c): c is string => typeof c === "string" && MEME_GT_CATEGORIES.has(c));
  if (!hits.length) return { meme: false, because: "Not in a meme category on GeckoTerminal" };
  const shown = names.filter((n): n is string => typeof n === "string").slice(0, 3);
  return { meme: true, because: `GeckoTerminal lists it under ${(shown.length ? shown : hits).join(", ")}` };
}
