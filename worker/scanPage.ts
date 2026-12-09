// The shareable scan link. /api/wallet/<address>/scan returns the scan as JSON;
// /scan/<address> serves the app's page with link-preview tags carrying the
// numbers, so a pasted link shows them in X, Telegram or Discord.
import type { AppEnv } from "./env";
import { json } from "./http";
import { scanWallet, type ScanResult } from "./scan";
import { isPubkey } from "./validate";
import { scanSummary, shortWallet } from "../src/scanText";

const SCAN_TTL = 600;

/** The scan for one wallet, from the edge cache when it's under ten minutes old. */
export async function getScan(origin: string, address: string, env: AppEnv, ip: string): Promise<ScanResult | "limited"> {
  const key = new Request(`${origin}/api/wallet/${address}/scan`, { method: "GET" });
  const hit = await caches.default.match(key);
  if (hit) return (await hit.json()) as ScanResult;
  // A scan costs up to ~40 upstream calls, so fresh ones are rationed per visitor.
  const { success } = await env.SCAN_LIMITER.limit({ key: ip });
  if (!success) return "limited";
  const scan = await scanWallet(env, address);
  await caches.default
    .put(key, new Response(JSON.stringify(scan), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${SCAN_TTL}` } }))
    .catch(() => {});
  return scan;
}

export async function scanApi(origin: string, address: string, env: AppEnv, ip: string): Promise<Response> {
  const scan = await getScan(origin, address, env, ip);
  if (scan === "limited") return json({ error: "Too many new scans, try again in a minute" }, 429, { "retry-after": "60" });
  return json(scan, 200, { "cache-control": `public, max-age=60` });
}

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function scanPage(request: Request, url: URL, env: AppEnv): Promise<Response> {
  const page = await env.ASSETS.fetch(new Request(new URL("/", url)));
  const address = url.pathname.split("/")[2] ?? "";
  if (!isPubkey(address)) return page;

  let description = "A quick scan of a Solana wallet's tokens: what they'd sell for, its memecoins, and the ones with no market left.";
  try {
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    const scan = await getScan(url.origin, address, env, ip);
    if (scan !== "limited") description = scanSummary(scan);
  } catch {
    /* the page still works; the preview just has no numbers */
  }
  const title = `Wallet scan · ${shortWallet(address)} · pristine`;
  const tags = [
    ["property", "og:type", "website"],
    ["property", "og:site_name", "pristine"],
    ["property", "og:title", title],
    ["property", "og:description", description],
    ["property", "og:url", url.origin + url.pathname],
    ["property", "og:image", `${url.origin}/og.png`],
    ["property", "og:image:width", "1200"],
    ["property", "og:image:height", "630"],
    ["name", "twitter:card", "summary_large_image"],
    ["name", "twitter:title", title],
    ["name", "twitter:description", description],
    ["name", "twitter:image", `${url.origin}/og.png`],
  ]
    .map(([attr, key, value]) => `<meta ${attr}="${key}" content="${escapeAttr(value)}" />`)
    .join("");

  return new HTMLRewriter()
    .on("title", { element: (e) => void e.setInnerContent(title) })
    .on('meta[name="description"]', { element: (e) => void e.setAttribute("content", description) })
    .on('meta[property^="og:"], meta[name^="twitter:"]', { element: (e) => void e.remove() })
    .on("head", { element: (e) => void e.append(tags, { html: true }) })
    .transform(page);
}
