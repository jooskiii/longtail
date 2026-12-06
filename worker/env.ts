// Secrets live in Cloudflare (wrangler secret put) in production and in .env locally.
// They are only ever read inside the Worker; the browser never sees them.
export interface Secrets {
  COINGECKO_API_KEY: string;
  JUPITER_API_KEY: string;
  SOLANA_RPC_URL: string;
}

export type AppEnv = Env & Secrets;
