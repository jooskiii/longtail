// The public counter: wallets cleaned and SOL taken back. The browser reports the
// signatures of a cleanup once they confirm; each one is fetched from the chain and
// checked (worker/verifyCleanup.ts) before it counts, so the totals can't be padded
// with made-up numbers. Only the totals ever leave the Worker.
import { DurableObject } from "cloudflare:workers";
import type { AppEnv } from "./env";
import { badRequest, json } from "./http";
import { isSignature } from "./validate";
import { verifyCleanup, type Cleanup, type ParsedTx } from "./verifyCleanup";
import type { StatsSummary } from "../src/stats";

/** One instance holds every counted cleanup, in its own SQLite database. */
export class Stats extends DurableObject<AppEnv> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: AppEnv) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS cleanups (signature TEXT PRIMARY KEY, wallet TEXT NOT NULL, lamports INTEGER NOT NULL, block_time INTEGER NOT NULL)",
    );
  }

  /** The signatures not counted yet, so known ones aren't fetched again. */
  unknown(signatures: string[]): string[] {
    if (!signatures.length) return [];
    const have = new Set(
      this.sql
        .exec<{ signature: string }>(`SELECT signature FROM cleanups WHERE signature IN (${signatures.map(() => "?").join(",")})`, ...signatures)
        .toArray()
        .map((r) => r.signature),
    );
    return signatures.filter((s) => !have.has(s));
  }

  add(rows: Cleanup[]): StatsSummary {
    for (const r of rows) {
      this.sql.exec("INSERT OR IGNORE INTO cleanups VALUES (?, ?, ?, ?)", r.signature, r.wallet, r.lamports, r.blockTime);
    }
    return this.summary();
  }

  summary(): StatsSummary {
    const row = this.sql
      .exec<{ wallets: number; transactions: number; lamports: number }>(
        "SELECT COUNT(DISTINCT wallet) AS wallets, COUNT(*) AS transactions, COALESCE(SUM(lamports), 0) AS lamports FROM cleanups",
      )
      .one();
    return { wallets: Number(row.wallets), transactions: Number(row.transactions), lamports: Number(row.lamports) };
  }
}

const statsStub = (env: AppEnv) => env.STATS.get(env.STATS.idFromName("all"));

export const MAX_SIGNATURES = 10;
const MAX_BODY_BYTES = 2048;

/** GET /api/stats */
export async function statsApi(env: AppEnv): Promise<Response> {
  return json(await statsStub(env).summary());
}

/** POST /api/stats/record with {"signatures": [...]}: up to ten signatures from one cleanup. */
export async function recordApi(request: Request, env: AppEnv): Promise<Response> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "Request too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return badRequest("Body must be JSON");
  }
  const list = (body as { signatures?: unknown } | null)?.signatures;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_SIGNATURES || !list.every((s) => typeof s === "string" && isSignature(s))) {
    return badRequest(`signatures must be 1-${MAX_SIGNATURES} transaction signatures`);
  }
  const signatures = [...new Set(list as string[])];

  const stub = statsStub(env);
  const fresh = await stub.unknown(signatures);
  const rejected: Array<{ signature: string; why: string }> = [];
  const counted: Cleanup[] = [];
  if (fresh.length) {
    const upstream = await fetch(env.SOLANA_RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        fresh.map((signature, id) => ({
          jsonrpc: "2.0",
          id,
          method: "getTransaction",
          params: [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }],
        })),
      ),
    });
    // A busy RPC answers 429: pass that on, so the browser waits and tries again.
    if (upstream.status === 429) return json({ error: "The Solana RPC is busy, try again shortly" }, 429, { "retry-after": "3" });
    if (!upstream.ok) return json({ error: "Couldn't reach the Solana RPC" }, 502);
    const answers = (await upstream.json()) as Array<{ id: number; result?: ParsedTx | null }>;
    const byId = new Map(answers.map((a) => [a.id, a.result ?? null]));
    const now = Math.floor(Date.now() / 1000);
    fresh.forEach((signature, id) => {
      const v = verifyCleanup(signature, byId.get(id) ?? null, now);
      if ("why" in v) rejected.push({ signature, why: v.why });
      else counted.push(v);
    });
  }
  const summary = counted.length ? await stub.add(counted) : await stub.summary();
  return json({ summary, counted: counted.length, alreadyCounted: signatures.length - fresh.length, rejected });
}
