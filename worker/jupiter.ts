import type { AppEnv } from "./env";
import { badRequest, relay } from "./http";
import { intInRange, isBaseUnitAmount, isPubkey } from "./validate";

const BUILD_URL = "https://api.jup.ag/swap/v2/build";
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

/**
 * Proxy for Jupiter's /swap/v2/build, narrowed on purpose:
 * the output is always SOL and the taker is always the user's own wallet.
 * The response is raw instructions; the browser adds a closeAccount after the
 * swap and asks the user's wallet to sign. Nothing is signed or sent here.
 */
export async function buildSellToSol(url: URL, env: AppEnv): Promise<Response> {
  const inputMint = url.searchParams.get("inputMint");
  const taker = url.searchParams.get("taker");
  const amount = url.searchParams.get("amount");
  if (!isPubkey(inputMint)) return badRequest("inputMint must be a Solana address");
  if (inputMint === WRAPPED_SOL) return badRequest("inputMint is already SOL");
  if (!isPubkey(taker)) return badRequest("taker must be a Solana address");
  if (!isBaseUnitAmount(amount)) return badRequest("amount must be a positive whole number of base units");

  const slippage = intInRange(url.searchParams.get("slippageBps") ?? "300", 1, 5000);
  const maxAccounts = intInRange(url.searchParams.get("maxAccounts") ?? "40", 8, 64);
  if (slippage === null) return badRequest("slippageBps must be 1-5000");
  if (maxAccounts === null) return badRequest("maxAccounts must be 8-64");

  const upstreamUrl = new URL(BUILD_URL);
  upstreamUrl.search = new URLSearchParams({
    inputMint,
    outputMint: WRAPPED_SOL,
    amount,
    taker,
    slippageBps: String(slippage),
    maxAccounts: String(maxAccounts),
    wrapAndUnwrapSol: "true",
  }).toString();

  const upstream = await fetch(upstreamUrl, {
    headers: { accept: "application/json", "x-api-key": env.JUPITER_API_KEY },
  });
  return relay(upstream);
}
