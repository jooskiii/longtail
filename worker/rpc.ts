import type { AppEnv } from "./env";
import { json, relay } from "./http";

// Only the JSON-RPC methods the app needs. Anything else is refused, so the
// proxy can't be used as a general-purpose RPC endpoint on your key.
const ALLOWED_METHODS = new Set([
  "getTokenAccountsByOwner",
  "getMultipleAccounts",
  "getAccountInfo",
  "getBalance",
  "getLatestBlockhash",
  "getSignatureStatuses",
  "getRecentPrioritizationFees",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "simulateTransaction",
  "sendTransaction",
]);

const MAX_BODY_BYTES = 64 * 1024;
const MAX_BATCH = 10;

export async function rpcProxy(request: Request, env: AppEnv): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) {
    return json({ error: "Request too large" }, 413);
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return json({ error: "Request too large" }, 413);

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json({ error: "Body must be JSON-RPC" }, 400);
  }
  const calls = Array.isArray(parsed) ? parsed : [parsed];
  if (calls.length === 0 || calls.length > MAX_BATCH) {
    return json({ error: `Send between 1 and ${MAX_BATCH} calls` }, 400);
  }
  for (const call of calls) {
    const method = (call as { method?: unknown } | null)?.method;
    if (typeof method !== "string" || !ALLOWED_METHODS.has(method)) {
      return json({ error: "RPC method not allowed" }, 403);
    }
  }

  const upstream = await fetch(env.SOLANA_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: text,
  });
  return relay(upstream);
}
