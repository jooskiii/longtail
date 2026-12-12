// Which tokens are memecoins, by CoinGecko's own data. Used by "Dump memecoins" on the
// main page and by the scan (worker/scan.ts), which apply the same rules (the scan checks
// fewer tokens, to fit one Worker call).
//
// A token counts when any of these says so:
// - CoinGecko lists it as a coin with a category that has "meme" in the name;
// - GeckoTerminal puts it in a meme, animal or Pump.fun category;
// - GeckoTerminal tracks it as a launchpad token (pump.fun and the like), which most
//   small memecoins are and which often have no category at all.
// These are the "tagged" memecoins. Small memecoins often never get any of these, so the
// dump's "All memecoins" position also counts untagged tokens whose trading has died or is
// dying, by the autopsy (MEME_SCHEME in src/dial.tsx). No data at all means left alone.
// Pure; the lookups are in src/signals.ts.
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

/** GeckoTerminal's token info: its categories, and whether it's a launchpad token. null without either. */
export function fromTokenInfo(attrs: { gt_category_ids?: unknown; categories?: unknown; launchpad_details?: unknown } | null | undefined): MemeEvidence | null {
  if (!attrs) return null;
  const ids = Array.isArray(attrs.gt_category_ids) ? attrs.gt_category_ids : null;
  const byCategory = ids ? fromGtCategories(ids, Array.isArray(attrs.categories) ? attrs.categories : []) : null;
  if (byCategory?.meme) return byCategory;
  const pad = attrs.launchpad_details as { completed?: unknown; graduation_percentage?: unknown } | null | undefined;
  if (pad && typeof pad === "object") {
    const pct = typeof pad.graduation_percentage === "number" ? pad.graduation_percentage : null;
    const where =
      pad.completed === true
        ? "graduated from its launchpad"
        : pct !== null
          ? `still on its launchpad's bonding curve, ${pct < 1 ? pct.toFixed(2) : Math.round(pct)}% of the way to graduating`
          : "still on its launchpad's bonding curve";
    return { meme: true, because: `GeckoTerminal tracks it as a launchpad token (pump.fun and the like), ${where}` };
  }
  return byCategory;
}

export function fromGtCategories(ids: unknown[], names: unknown[] = []): MemeEvidence {
  const hits = ids.filter((c): c is string => typeof c === "string" && MEME_GT_CATEGORIES.has(c));
  if (!hits.length) return { meme: false, because: "Not in a meme category on GeckoTerminal" };
  const shown = names.filter((n): n is string => typeof n === "string").slice(0, 3);
  return { meme: true, because: `GeckoTerminal lists it under ${(shown.length ? shown : hits).join(", ")}` };
}
