// Simulation lab: plans a cleanup for any wallet and simulates it. It never
// connects a wallet, never signs and never sends. Driven from the browser
// console via window.longtailLab; route fetching is resumable (routes already
// fetched are kept between calls).
import { PublicKey } from "@solana/web3.js";
import type { BuildResult } from "./tx/jupiter";
import { latestBlockhash } from "./tx/simulate";
import {
  approvalBatches,
  buildProbe,
  fetchRoutes,
  finalTransactions,
  SKIP_ROUTE_BELOW_USD,
  loadHoldings,
  planCleanup,
  probeRecipes,
  type Holding,
  type Plan,
} from "./tx/plan";

let owner: PublicKey | null = null;
let holdings = new Map<string, Holding>();
const routes = new Map<string, BuildResult>();
let lastPlan: Plan | null = null;

async function loadAccounts(wallet: string): Promise<number> {
  owner = new PublicKey(wallet);
  holdings = await loadHoldings(wallet);
  return holdings.size;
}

/** Fetch sale routes the way the wallet page does (concurrent, adaptive). Resumable; returns timing. */
async function fetchBuilds(mints: string[], skipBelowUsd: Record<string, number | null> = {}): Promise<Record<string, unknown>> {
  if (!owner) throw new Error("loadAccounts first");
  const todo = mints.filter((m) => !routes.has(m));
  const skip = new Set(todo.filter((m) => (skipBelowUsd[m] ?? null) !== null && (skipBelowUsd[m] as number) < SKIP_ROUTE_BELOW_USD));
  const t0 = performance.now();
  const got = await fetchRoutes(owner.toBase58(), holdings, todo, () => {}, { skip });
  for (const [m, r] of got) routes.set(m, r);
  return {
    seconds: Math.round((performance.now() - t0) / 100) / 10,
    requested: todo.length - skip.size,
    skipped: skip.size,
    ok: [...got.values()].filter((r) => r.ok).length,
    rateLimited: [...got.values()].filter((r) => !r.ok && r.status === 429).length,
  };
}

async function run(mints: string[], labels: Record<string, string> = {}) {
  if (!owner) throw new Error("loadAccounts first");
  const plan = await planCleanup(owner, holdings, routes, mints);
  lastPlan = plan;
  const name = (m: string) => labels[m] ?? m.slice(0, 4);
  // The same last step the wallet page runs: fresh blockhash, explicit limits, simulate again.
  const final = await finalTransactions(owner, approvalBatches(plan).flat());
  return {
    final: {
      ready: final.ready.map((f) => ({
        bytes: f.packed.bytes,
        computeUnits: f.computeUnits,
        unitsConsumed: f.sim.unitsConsumed,
        loadedBytes: f.sim.loadedBytes,
        loadedBytesLimit: f.loadedBytesLimit,
      })),
      dropped: final.dropped.map((d) => ({ why: d.why, err: d.sim?.err ?? null, logsTail: d.sim?.logsTail ?? [] })),
    },
    transactions: plan.transactions.map((t) => ({
      sells: t.items.filter((i) => i.kind === "sell").map((i) => name(i.mint.toBase58())),
      burns: t.items.filter((i) => i.kind === "burn").map((i) => name(i.mint.toBase58())),
      bytes: t.bytes,
      accounts: t.accounts,
      ok: t.sim.ok,
      unitsConsumed: t.sim.unitsConsumed,
      err: t.sim.ok ? null : t.sim.err,
      logsTail: t.sim.ok ? [] : t.sim.logsTail,
    })),
    leftovers: plan.leftovers.map((l) => ({ ...l, mint: name(l.mint) })),
    skipped: plan.skipped,
    converted: plan.converted.map((c) => ({ ...c, mint: name(c.mint) })),
    tooBig: plan.tooBig.map(name),
    expectedLamports: plan.expectedLamports.toString(),
    depositLamports: plan.depositLamports.toString(),
  };
}

/** Build and simulate the wallet page's probe set for the last run (never signed). */
async function probe(set: 1 | 2 | 3 = 3) {
  if (!owner || !lastPlan) throw new Error("run first");
  const list = probeRecipes(lastPlan, owner, await latestBlockhash(), (i) => i.mint.toBase58().slice(0, 4), set);
  const out = [];
  for (const r of list) {
    const b = await buildProbe(owner, r.items, r.opts);
    out.push({ id: r.id, bytes: b?.bytes ?? null, ok: b?.sim.ok ?? false, err: b ? b.sim.err : "could not build", loadedBytes: b?.sim.loadedBytes ?? null });
  }
  return out;
}

declare global {
  interface Window {
    longtailLab: unknown;
  }
}
window.longtailLab = { loadAccounts, fetchBuilds, run, probe };
document.getElementById("status")!.textContent = "Ready. Simulation only: no wallet, no signing.";
