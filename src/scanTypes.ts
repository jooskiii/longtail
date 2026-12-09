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
  /** CoinGecko's value of the fungible tokens: last price × balance. */
  listedUsd: number;
  /** What selling them might fetch: each sold into its liquidity as one constant-product pool. */
  saleUsd: number;
  memes: { count: number; listedUsd: number; saleUsd: number; unchecked: number };
  noMarket: { count: number; listedUsd: number; saleUsd: number; depositsLamports: number };
  /** One entry per token, most valuable first: does it have a market? Drawn as the fan on the scan page. */
  rays: Array<0 | 1>;
  /** True if a cap on upstream calls left something out. */
  partial: boolean;
}
