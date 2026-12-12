import { saleEstimate, scanSummary, solText, usdText } from "../src/scanText.ts";
import { fromCoinCategories, fromGtCategories } from "../src/memes.ts";

let fail = 0;
const check = (name: string, ok: boolean, got: unknown) => {
  if (!ok) {
    fail++;
    console.error(`FAIL ${name}: got ${JSON.stringify(got)}`);
  }
};
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

check("deep pool sells at about the listed value", near(saleEstimate(10, 1_000_000), 10 * 500_000 / 500_010), saleEstimate(10, 1_000_000));
check("holding as big as the pool's side sells for half", near(saleEstimate(500, 1_000), 250), saleEstimate(500, 1_000));
check("no liquidity sells for nothing", saleEstimate(10, 0) === 0, saleEstimate(10, 0));
check("no value sells for nothing", saleEstimate(0, 1_000) === 0, saleEstimate(0, 1_000));
check("usd under a cent", usdText(0.004) === "<$0.01", usdText(0.004));
check("usd thousands", usdText(1234.5) === "$1,235", usdText(1234.5));
check("sol small", solText(0.12345) === "0.1235", solText(0.12345));

const summary = scanSummary({
  wallet: "x", scannedAt: "", solUsd: 100, tokens: 3, nonFungible: 0, emptyAccounts: 1, depositsLamports: 8_000_000,
  memes: { count: 1, listedUsd: 5, saleUsd: 4, unchecked: 0 },
  noMarket: { count: 2, depositsLamports: 4_000_000 }, rays: [1, 0, 0], partial: false,
});
check("summary", summary === "Memecoins: 1, worth ≈ $4.00. No real market: 2 of 3 tokens, 0.0040 SOL locked in their accounts.", summary);

// Memecoins need positive evidence from CoinGecko's categories.
check("listed meme", fromCoinCategories(["Solana Ecosystem", "Meme", "Dog-Themed"]).meme, fromCoinCategories(["Meme"]));
check("listed meme names the category", fromCoinCategories(["Solana Meme"]).because === "CoinGecko lists it under Solana Meme", fromCoinCategories(["Solana Meme"]));
check("listed, not meme", !fromCoinCategories(["Stablecoins", "Solana Ecosystem"]).meme, null);
check("unlisted pump.fun", fromGtCategories(["pump-fun"], ["Pump.fun"]).meme, null);
check("unlisted, not meme", !fromGtCategories(["defi"], ["DeFi"]).meme, null);
check("junk category values ignored", !fromCoinCategories([null, 3, { meme: 1 }]).meme, null);

if (fail) {
  console.error(`scan: ${fail} failed`);
  process.exit(1);
}
console.log("scan: all passed");
