// The shape of a wallet scan (worker/scan.ts), shared with the browser.

export interface ScanResult {
  wallet: string;
  scannedAt: string;
  solUsd: number | null;
  /** Fungible tokens held (wrapped SOL aside). */
  tokens: number;
  /** NFTs and other 0-decimal collectibles: counted, never touched. */
  nonFungible: number;
  emptyAccounts: number;
  /** SOL held as deposits in the fungible and empty token accounts, all of which pristine can close. */
  depositsLamports: number;
  /**
   * Memecoins by CoinGecko's categories (src/memes.ts). listedUsd is CoinGecko's value (last price ×
   * balance); saleUsd what selling them might fetch, each sold into its liquidity as one constant-product pool.
   */
  memes: { count: number; listedUsd: number; saleUsd: number; unchecked: number };
  /** Tokens with under $1,000 of liquidity, and the SOL held as deposits in their accounts. */
  noMarket: { count: number; depositsLamports: number };
  /** One entry per token, most valuable first: does it have a market? Drawn as the fan on the scan page. */
  rays: Array<0 | 1>;
  /** True if a cap on upstream calls left something out. */
  partial: boolean;
}
