import { classify, needsGtScore, selectedByDial, type Signals, type Verdict } from "../src/classify.ts";

const base: Signals = { pools: 2, vol24: 0, vol30: 0, vol90: 0, gtTransaction: 0, mintAuthority: false };
const s = (o: Partial<Signals>): Signals => ({ ...base, ...o });

const cases: Array<[string, Signals, Verdict]> = [
  ["no trading at all", s({}), "dead"],
  ["dust trades only", s({ vol30: 4.9, vol24: 0.5 }), "dead"],
  ["GT score unknown can't be Dead", s({ gtTransaction: null }), "probably-dead"],
  ["GT transaction score above 0", s({ gtTransaction: 12 }), "probably-dead"],
  ["$60 a month", s({ vol30: 60, vol24: 2 }), "probably-dead"],
  ["$60 a month but $6 today", s({ vol30: 60, vol24: 6 }), "unlikely-to-recover"],
  ["$400 a month", s({ vol30: 400, vol24: 30, vol90: 900 }), "unlikely-to-recover"],
  ["$1,500 a month, falling hard", s({ vol30: 1_500, vol24: 40, vol90: 12_000 }), "unlikely-to-recover"],
  ["$1,500 a month, steady", s({ vol30: 1_500, vol24: 40, vol90: 4_000 }), "not-classified"],
  ["$5,000 a month", s({ vol30: 5_000, vol24: 100, vol90: 60_000 }), "not-classified"],
  ["no pools", s({ pools: 0 }), "not-classified"],
  ["CoinGecko unreachable", s({ pools: null }), "not-classified"],
  ["no candles", s({ vol30: null }), "not-classified"],
  ["mint authority vetoes", s({ mintAuthority: true }), "not-classified"],
  ["mint authority unknown vetoes", s({ mintAuthority: null }), "not-classified"],
];

let fail = 0;
for (const [label, sig, want] of cases) {
  const got = classify(sig).verdict;
  if (got !== want) {
    fail++;
    console.error(`FAIL ${label}: got ${got}, want ${want}`);
  }
}

const dial: Array<[Verdict, "definitely" | "probably" | "maybe", boolean]> = [
  ["dead", "definitely", true],
  ["probably-dead", "definitely", false],
  ["probably-dead", "probably", true],
  ["unlikely-to-recover", "probably", false],
  ["unlikely-to-recover", "maybe", true],
  ["not-classified", "maybe", false],
];
for (const [v, d, want] of dial) {
  if (selectedByDial(v, d) !== want) {
    fail++;
    console.error(`FAIL dial ${d} with ${v}: want ${want}`);
  }
}

if (needsGtScore({ pools: 1, vol24: 0, vol30: 10 })) {
  fail++;
  console.error("FAIL needsGtScore: $10 a month can't be Dead");
}
if (!needsGtScore({ pools: 1, vol24: 0, vol30: 0 })) {
  fail++;
  console.error("FAIL needsGtScore: $0 a month could be Dead");
}

if (fail) {
  console.error(`classify: ${fail} failed`);
  process.exit(1);
}
console.log("classify: all passed");
