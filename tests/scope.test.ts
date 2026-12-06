import { isNft, splitByScope } from "../src/scope.ts";

const supplies = new Map([
  ["nft", "1"],
  ["sft", "500"], // 0 decimals, many copies: fungible for our purposes
  ["coin", "1000000000000"],
]);
const cases: Array<[string, { mint: string; decimals: number; amountRaw: string }, boolean]> = [
  ["1-of-1 NFT", { mint: "nft", decimals: 0, amountRaw: "1" }, true],
  ["0-decimal token with supply > 1, holding 1", { mint: "sft", decimals: 0, amountRaw: "1" }, false],
  ["normal token", { mint: "coin", decimals: 6, amountRaw: "1" }, false],
  ["decimals > 0 is never an NFT even if supply unknown", { mint: "unknown", decimals: 9, amountRaw: "1" }, false],
  ["supply unknown, 0 decimals, balance 1: fall back to NFT", { mint: "unknown", decimals: 0, amountRaw: "1" }, true],
  ["supply unknown, 0 decimals, balance 7: fungible", { mint: "unknown", decimals: 0, amountRaw: "7" }, false],
  ["empty account of a 1-of-1 NFT mint", { mint: "nft", decimals: 0, amountRaw: "0" }, true],
];
let fail = 0;
for (const [label, acct, want] of cases) {
  const got = isNft(acct, supplies);
  if (got !== want) { fail++; console.log("FAIL", label, got); }
}
const split = splitByScope(cases.map(([, a]) => a), supplies);
if (split.nfts.length + split.fungible.length !== cases.length) { fail++; console.log("FAIL split lost accounts"); }
console.log(fail === 0 ? "scope: all passed" : `scope: ${fail} failed`);
if (fail > 0) process.exit(1);
