// Browser-side calls. Everything goes to our own /api proxy; no keys live here.

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const LAMPORTS_PER_SOL = 1_000_000_000;

export interface TokenAccount {
  address: string;
  mint: string;
  program: "token" | "token-2022";
  amountRaw: string;
  decimals: number;
  lamports: number;
  frozen: boolean;
}

export interface Holding {
  address: string;
  name: string | null;
  symbol: string | null;
  valueUsd: number | null;
  reserveUsd: number | null;
  coingeckoId: string | null;
}

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (body as { error?: string } | null)?.error ?? `Request failed (${res.status})`;
    throw new Error(message);
  }
  return body;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Every SPL Token and Token-2022 account the wallet owns, including empty ones. */
export async function fetchTokenAccounts(owner: string): Promise<TokenAccount[]> {
  const call = (id: number, programId: string) => ({
    jsonrpc: "2.0",
    id,
    method: "getTokenAccountsByOwner",
    params: [owner, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }],
  });
  const results = (await getJson("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([call(1, TOKEN_PROGRAM), call(2, TOKEN_2022_PROGRAM)]),
  })) as Array<{ id: number; result?: { value: RpcTokenAccount[] }; error?: { message: string } }>;

  return results.flatMap((r) => {
    if (r.error) throw new Error(r.error.message);
    const program = r.id === 1 ? "token" : "token-2022";
    return (r.result?.value ?? []).map((a) => {
      const info = a.account.data.parsed.info;
      return {
        address: a.pubkey,
        mint: info.mint,
        program,
        amountRaw: info.tokenAmount.amount,
        decimals: info.tokenAmount.decimals,
        lamports: a.account.lamports,
        frozen: info.state === "frozen",
      } satisfies TokenAccount;
    });
  });
}

interface RpcTokenAccount {
  pubkey: string;
  account: {
    lamports: number;
    data: { parsed: { info: { mint: string; state: string; tokenAmount: { amount: string; decimals: number } } } };
  };
}

const KEYS_PER_CALL = 100; // getMultipleAccounts limit
const CALLS_PER_BATCH = 5; // keeps each request well under the proxy's 64KB body cap

/**
 * Total supply of each mint, read from chain. Used to tell NFTs (0 decimals,
 * supply of exactly 1) from fungible tokens. Mints the RPC doesn't return are
 * left out of the map.
 */
export async function fetchMintSupplies(mints: string[]): Promise<Map<string, string>> {
  const supplies = new Map<string, string>();
  const chunks: string[][] = [];
  for (let i = 0; i < mints.length; i += KEYS_PER_CALL) chunks.push(mints.slice(i, i + KEYS_PER_CALL));

  for (let i = 0; i < chunks.length; i += CALLS_PER_BATCH) {
    const group = chunks.slice(i, i + CALLS_PER_BATCH);
    const results = (await getJson("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        group.map((keys, j) => ({
          jsonrpc: "2.0",
          id: j,
          method: "getMultipleAccounts",
          params: [keys, { encoding: "jsonParsed", commitment: "confirmed" }],
        })),
      ),
    })) as Array<{ id: number; result?: { value: Array<RpcMintAccount | null> }; error?: { message: string } }>;

    for (const r of results) {
      if (r.error) throw new Error(r.error.message);
      const keys = group[r.id] ?? [];
      (r.result?.value ?? []).forEach((acct, k) => {
        const supply = acct?.data?.parsed?.info?.supply;
        if (typeof supply === "string" && keys[k]) supplies.set(keys[k], supply);
      });
    }
  }
  return supplies;
}

interface RpcMintAccount {
  data?: { parsed?: { info?: { supply?: string; mintAuthority?: string | null } } };
}

export interface MintInfo {
  supply: string;
  /** True when someone can still mint more of this token. */
  mintAuthority: boolean;
}

const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/** Supply and mint authority of each mint, read from chain in batches. Mints the RPC doesn't return are left out. */
export async function fetchMintInfo(mints: string[]): Promise<Map<string, MintInfo>> {
  const out = new Map<string, MintInfo>();
  const chunks: string[][] = [];
  for (let i = 0; i < mints.length; i += KEYS_PER_CALL) chunks.push(mints.slice(i, i + KEYS_PER_CALL));
  for (let i = 0; i < chunks.length; i += CALLS_PER_BATCH) {
    const group = chunks.slice(i, i + CALLS_PER_BATCH);
    const results = (await getJson("/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        group.map((keys, j) => ({
          jsonrpc: "2.0",
          id: j,
          method: "getMultipleAccounts",
          params: [keys, { encoding: "jsonParsed", commitment: "confirmed" }],
        })),
      ),
    })) as Array<{ id: number; result?: { value: Array<RpcMintAccount | null> }; error?: { message: string } }>;
    for (const r of results) {
      if (r.error) throw new Error(r.error.message);
      const keys = group[r.id] ?? [];
      (r.result?.value ?? []).forEach((acct, k) => {
        const info = acct?.data?.parsed?.info;
        if (typeof info?.supply !== "string" || !keys[k]) return;
        const auth = info.mintAuthority ?? null;
        out.set(keys[k], { supply: info.supply, mintAuthority: auth !== null && auth !== SYSTEM_PROGRAM });
      });
    }
  }
  return out;
}

const BALANCES_PER_PAGE = 100;
const MAX_BALANCE_PAGES = 50; // matches the proxy's page limit

/**
 * CoinGecko's view of the wallet: prices, values, pool reserves, listed-coin ids.
 * The endpoint returns 100 holdings per page with `total_holdings` alongside;
 * keep reading pages until a short page or the total is reached.
 */
export async function fetchHoldings(owner: string): Promise<Holding[]> {
  return (await fetchWallet(owner)).holdings;
}

/** CoinGecko's wallet view plus the SOL price from its native balance row (null if missing). */
export async function fetchWallet(owner: string): Promise<{ holdings: Holding[]; solUsd: number | null }> {
  const balances: Array<Record<string, unknown>> = [];
  for (let page = 1; page <= MAX_BALANCE_PAGES; page++) {
    const body = (await getJson(`/api/wallet/${owner}/balances?page=${page}`)) as {
      data?: { attributes?: { total_holdings?: number; balances?: Array<Record<string, unknown>> } };
    };
    const attrs = body.data?.attributes;
    const batch = attrs?.balances ?? [];
    balances.push(...batch);
    const total = typeof attrs?.total_holdings === "number" ? attrs.total_holdings : Infinity;
    if (batch.length < BALANCES_PER_PAGE || balances.length >= total) break;
  }
  const native = balances.find((b) => b.token_type === "native");
  const holdings = balances
    .filter((b) => b.token_type !== "native")
    .map((b) => ({
      address: String(b.address ?? ""),
      name: typeof b.name === "string" ? b.name : null,
      symbol: typeof b.symbol === "string" ? b.symbol : null,
      valueUsd: num(b.value_usd),
      reserveUsd: num(b.total_reserve_in_usd),
      coingeckoId: typeof b.coingecko_coin_id === "string" ? b.coingecko_coin_id : null,
    }));
  return { holdings, solUsd: num(native?.price_usd) };
}
