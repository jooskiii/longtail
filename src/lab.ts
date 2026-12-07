// Simulation lab: plans a cleanup for any wallet and simulates it. It never
// connects a wallet, never signs and never sends. Driven from the browser
// console via window.longtailLab; route fetching is resumable because each
// console call has a time limit.
import { PublicKey } from "@solana/web3.js";
import { fetchSellBuild, type BuildResult } from "./tx/jupiter";
import { latestBlockhash } from "./tx/simulate";
import {
  approvalBatches,
  buildProbe,
  finalTransactions,
  loadHoldings,
  planCleanup,
  probeRecipes,
  type Holding,
  type Plan,
} from "./tx/plan";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let owner: PublicKey | null = null;
let holdings = new Map<string, Holding>();
const routes = new Map<string, BuildResult>();
let lastPlan: Plan | null = null;

async function loadAccounts(wallet: string): Promise<number> {
  owner = new PublicKey(wallet);
  holdings = await loadHoldings(wallet);
  return holdings.size;
}

async function fetchBuilds(mints: string[], maxMs = 30_000): Promise<{ done: number; total: number }> {
  if (!owner) throw new Error("loadAccounts first");
  const start = Date.now();
  for (const mint of mints) {
    if (routes.has(mint)) continue;
    if (Date.now() - start > maxMs) break;
    const h = holdings.get(mint);
    if (!h) {
      routes.set(mint, { ok: false, status: 0, error: "not held" });
      continue;
    }
    const r = await fetchSellBuild(mint, owner.toBase58(), h.amountRaw, 40);
    await sleep(3200);
    if (!r.ok && r.status === 429) continue; // retry on the next call
    routes.set(mint, r);
  }
  return { done: mints.filter((m) => routes.has(m)).length, total: mints.length };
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
