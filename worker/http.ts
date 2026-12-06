export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

export function badRequest(message: string): Response {
  return json({ error: message }, 400);
}

/**
 * Pass an upstream response back to the browser without leaking upstream headers.
 * 429s stay 429 so the app can back off; upstream 5xx become a generic 502.
 */
export async function relay(upstream: Response): Promise<Response> {
  if (upstream.status >= 500) return json({ error: "Upstream service error" }, 502);
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json" },
  });
}

/**
 * Serve from Cloudflare's edge cache when possible. The cache key is our own URL,
 * which never contains an API key. Note: the Cache API only works on a custom
 * domain; on *.workers.dev it silently does nothing.
 */
export async function cached(
  request: Request,
  ctx: ExecutionContext,
  ttlSeconds: number,
  produce: () => Promise<Response>,
): Promise<Response> {
  const cache = caches.default;
  const key = new Request(new URL(request.url).toString(), { method: "GET" });
  const hit = await cache.match(key);
  if (hit) {
    const response = new Response(hit.body, hit);
    response.headers.set("x-cache", "HIT");
    return response;
  }
  const fresh = await produce();
  if (fresh.status !== 200) return fresh;
  const headers = new Headers(fresh.headers);
  headers.set("cache-control", `public, max-age=${ttlSeconds}`);
  const [forClient, forCache] = fresh.body ? fresh.body.tee() : [null, null];
  ctx.waitUntil(cache.put(key, new Response(forCache, { status: 200, headers })));
  headers.set("x-cache", "MISS");
  return new Response(forClient, { status: 200, headers });
}
