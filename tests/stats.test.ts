import { verifyCleanup, BACKFILL, type ParsedTx } from "../worker/verifyCleanup.ts";
import { isSignature } from "../worker/validate.ts";

const W = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin"; // stands in for a wallet
const OTHER = "So11111111111111111111111111111111111111112";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const SIG = "5".repeat(87);
const NOW = 1_800_000_000;

function tx(over: Partial<{ err: unknown; time: number; pre: number; post: number; ixs: unknown[]; keys: unknown[] }> = {}): ParsedTx {
  return {
    blockTime: over.time ?? NOW - 30,
    meta: { err: over.err ?? null, preBalances: [over.pre ?? 1_000_000], postBalances: [over.post ?? 3_000_000] },
    transaction: {
      signatures: [SIG],
      message: {
        accountKeys: (over.keys as never) ?? [{ pubkey: W, signer: true }, { pubkey: OTHER, signer: false }],
        instructions: (over.ixs as never) ?? [
          { programId: "ComputeBudget111111111111111111111111111111" },
          { programId: TOKEN, parsed: { type: "burn", info: {} } },
          { programId: TOKEN, parsed: { type: "closeAccount", info: { account: OTHER, destination: W, owner: W } } },
        ],
      },
    },
  };
}

let fail = 0;
const expect = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail++;
    console.log("FAIL", name, JSON.stringify(got), "wanted", JSON.stringify(want));
  }
};
const why = (t: ParsedTx | null, now = NOW) => {
  const v = verifyCleanup(SIG, t, now);
  return "why" in v ? v.why : "ok";
};

expect("a cleanup counts", verifyCleanup(SIG, tx(), NOW), { signature: SIG, wallet: W, lamports: 2_000_000, blockTime: NOW - 30 });
expect("missing", why(null), "not found");
expect("failed", why(tx({ err: { InstructionError: [0, "x"] } })), "failed on-chain");
expect("stale", why(tx({ time: NOW - 7200 })), "too old");
expect("backfill window", why(tx({ time: BACKFILL.from + 100 }), NOW), "ok");
expect("future", why(tx({ time: NOW + 3600 })), "too old");
expect("two signers", why(tx({ keys: [{ pubkey: W, signer: true }, { pubkey: OTHER, signer: true }] })), "not signed by one wallet");
expect(
  "Phantom's Lighthouse assertions are fine",
  why(tx({ ixs: [{ programId: "L2TExMFKdjpN9kozasaurPtfewpTkXatwHn4bVR6" }, { programId: TOKEN, parsed: { type: "closeAccount", info: { destination: W, owner: W } } }] })),
  "ok",
);
expect(
  "system transfer",
  why(tx({ ixs: [{ programId: "11111111111111111111111111111111" }, { programId: TOKEN, parsed: { type: "closeAccount", info: { destination: W, owner: W } } }] })),
  "uses other programs",
);
expect("rent elsewhere", why(tx({ ixs: [{ programId: TOKEN, parsed: { type: "closeAccount", info: { destination: OTHER, owner: W } } }] })), "closes no account into the wallet");
expect("no gain", why(tx({ pre: 3_000_000, post: 2_999_000 })), "no SOL came back");

expect("signature ok", isSignature("4".repeat(88)) || isSignature(SIG), true);
expect("pubkey is not a signature", isSignature(OTHER), false);
expect("junk", isSignature("../" + "1".repeat(80)), false);

console.log(fail === 0 ? "stats: all passed" : `stats: ${fail} failed`);
if (fail > 0) process.exit(1);
