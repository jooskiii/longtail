// Browser-side calls. Everything goes to our own /api proxy; no keys live here.

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const LAMPORTS_PER_SOL = 1_000_000_000;

export interface TokenAccount {
  address: string;
  mint: string;
  program: "token" | "token-2022";
  amountRaw: string;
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
    data: { parsed: { info: { mint: string; state: string; tokenAmount: { amount: string } } } };
  };
}

/** CoinGecko's view of the wallet: prices, values, pool reserves, listed-coin ids. */
export async function fetchHoldings(owner: string): Promise<Holding[]> {
  const body = (await getJson(`/api/wallet/${owner}/balances`)) as {
    data?: { attributes?: { balances?: Array<Record<string, unknown>> } };
  };
  return (body.data?.attributes?.balances ?? [])
    .filter((b) => b.token_type !== "native")
    .map((b) => ({
      address: String(b.address ?? ""),
      name: typeof b.name === "string" ? b.name : null,
      symbol: typeof b.symbol === "string" ? b.symbol : null,
      valueUsd: num(b.value_usd),
      reserveUsd: num(b.total_reserve_in_usd),
      coingeckoId: typeof b.coingecko_coin_id === "string" ? b.coingecko_coin_id : null,
    }));
}
