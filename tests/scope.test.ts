import { scopeOf, splitByScope, type Scope } from "../src/scope.ts";

const supplies = new Map([
  ["nft", "1"],
  ["edition", "500"], // 0 decimals, many copies, CoinGecko knows nothing
  ["listed-zero-dec", "1000000"], // 0 decimals but CoinGecko has data on it
  ["coin", "1000000000000"],
]);
const known = new Set(["listed-zero-dec", "coin"]);

type Case = [string, { mint: string; decimals: number; amountRaw: string }, ReadonlySet<string> | null, Scope];
const cases: Case[] = [
  ["1-of-1 NFT", { mint: "nft", decimals: 0, amountRaw: "1" }, known, "nft"],
  ["empty account of a 1-of-1 mint", { mint: "nft", decimals: 0, amountRaw: "0" }, known, "nft"],
  ["0-decimal edition CoinGecko doesn't know", { mint: "edition", decimals: 0, amountRaw: "1" }, known, "collectible"],
  ["0-decimal token CoinGecko does know", { mint: "listed-zero-dec", decimals: 0, amountRaw: "40" }, known, "fungible"],
  ["CoinGecko unreachable: edition stays in scope", { mint: "edition", decimals: 0, amountRaw: "1" }, null, "fungible"],
  ["normal token", { mint: "coin", decimals: 6, amountRaw: "1" }, known, "fungible"],
  ["decimals > 0, unknown everywhere", { mint: "x", decimals: 9, amountRaw: "1" }, known, "fungible"],
  ["supply unknown, 0 decimals, holding 1", { mint: "x", decimals: 0, amountRaw: "1" }, known, "nft"],
  ["supply unknown, 0 decimals, holding 7, CoinGecko blind", { mint: "x", decimals: 0, amountRaw: "7" }, known, "collectible"],
];
let fail = 0;
for (const [label, acct, cg, want] of cases) {
  const got = scopeOf(acct, supplies, cg);
  if (got !== want) { fail++; console.log("FAIL", label, "got", got, "want", want); }
}
const split = splitByScope(cases.map(([, a]) => a), supplies, known);
if (split.fungible.length + split.nft.length + split.collectible.length !== cases.length) {
  fail++;
  console.log("FAIL split lost accounts");
}
console.log(fail === 0 ? "scope: all passed" : `scope: ${fail} failed`);
if (fail > 0) process.exit(1);
