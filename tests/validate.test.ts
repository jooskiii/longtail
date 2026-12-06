import { isPubkey, base58Decode, isBaseUnitAmount, intInRange } from "../worker/validate.ts";
const cases: Array<[string, boolean]> = [
  ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", true],  // USDC mint
  ["So11111111111111111111111111111111111111112", true],   // wSOL
  ["11111111111111111111111111111111", true],              // system program
  ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", true],
  ["EPjFWdd5AufqSSqeM2qN1xzyb", false],                    // too short
  ["0OIl", false],                                          // not base58
  ["../../etc/passwd", false],
  ["", false],
];
let fail = 0;
for (const [s, want] of cases) { const got = isPubkey(s); if (got !== want) { fail++; console.log("FAIL", s, got); } }
if (base58Decode("11111111111111111111111111111111")!.length !== 32) { fail++; console.log("FAIL zeros"); }
if (!isBaseUnitAmount("1") || isBaseUnitAmount("0") || isBaseUnitAmount("18446744073709551616") || isBaseUnitAmount("1e9")) { fail++; console.log("FAIL amount"); }
if (intInRange("5", 1, 10) !== 5 || intInRange("11", 1, 10) !== null || intInRange("-1", 0, 10) !== null) { fail++; console.log("FAIL int"); }
console.log(fail === 0 ? "validate: all passed" : `validate: ${fail} failed`);
if (fail > 0) process.exit(1);
