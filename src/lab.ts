// Simulation lab: packs sell-and-close / burn-and-close actions for a wallet into
// as few transactions as fit, then simulates them. It never connects a wallet,
// never signs and never sends. Driven from the browser console via window.longtailLab.
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./tx/instructions";
import { fetchSellBuild, type BuildResult } from "./tx/jupiter";
import { compile, pack, type Item, type SellItem } from "./tx/pack";
import { latestBlockhash, simulate } from "./tx/simulate";

interface Holding {
  account: PublicKey;
  program: PublicKey;
  amountRaw: string;
  frozen: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const holdings = new Map<string, Holding>();
const builds = new Map<string, BuildResult & { maxAccounts?: number }>();
let owner: PublicKey | null = null;

async function loadAccounts(wallet: string): Promise<number> {
  owner = new PublicKey(wallet);
  holdings.clear();
  const call = (id: number, programId: string) => ({
    jsonrpc: "2.0",
    id,
    method: "getTokenAccountsByOwner",
    params: [wallet, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }],
  });
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([call(1, TOKEN_PROGRAM.toBase58()), call(2, TOKEN_2022_PROGRAM.toBase58())]),
  });
  const body = (await res.json()) as Array<{
    id: number;
    result: { value: Array<{ pubkey: string; account: { data: { parsed: { info: { mint: string; state: string; tokenAmount: { amount: string } } } } } }> };
  }>;
  for (const r of body) {
    for (const a of r.result.value) {
      const info = a.account.data.parsed.info;
      holdings.set(info.mint, {
        account: new PublicKey(a.pubkey),
        program: r.id === 1 ? TOKEN_PROGRAM : TOKEN_2022_PROGRAM,
        amountRaw: info.tokenAmount.amount,
        frozen: info.state === "frozen",
      });
    }
  }
  return holdings.size;
}

/** Fetch Jupiter builds, paced for our 20-per-minute swap limit. Resumable. */
async function fetchBuilds(mints: string[], maxMs = 40_000): Promise<{ done: number; total: number }> {
  if (!owner) throw new Error("loadAccounts first");
  const start = Date.now();
  for (const mint of mints) {
    if (builds.has(mint)) continue;
    if (Date.now() - start > maxMs) break;
    const h = holdings.get(mint);
    if (!h) {
      builds.set(mint, { ok: false, status: 0, error: "not held" });
      continue;
    }
    // Prefer small routes (they pack better); fall back to a bigger one.
    let result: BuildResult & { maxAccounts?: number } = await fetchSellBuild(mint, owner.toBase58(), h.amountRaw, 20);
    result.maxAccounts = 20;
    await sleep(3200);
    if (!result.ok && result.status !== 429) {
      result = await fetchSellBuild(mint, owner.toBase58(), h.amountRaw, 40);
      result.maxAccounts = 40;
      await sleep(3200);
    }
    if (!result.ok && result.status === 429) continue; // retry on next call
    builds.set(mint, result);
  }
  return { done: mints.filter((m) => builds.has(m)).length, total: mints.length };
}

function itemsFor(sellMints: string[], burnMints: string[], labels: Record<string, string>) {
  const items: Item[] = [];
  const skipped: Array<{ mint: string; why: string }> = [];
  for (const mint of sellMints) {
    const h = holdings.get(mint);
    const b = builds.get(mint);
    if (!h || h.frozen) skipped.push({ mint, why: h ? "frozen" : "not held" });
    else if (!b?.ok) skipped.push({ mint, why: `no route (${b?.ok === false ? b.error : "not fetched"})` });
    else items.push({ kind: "sell", label: labels[mint] ?? mint.slice(0, 4), mint: new PublicKey(mint), account: h.account, program: h.program, build: b.build });
  }
  for (const mint of burnMints) {
    const h = holdings.get(mint);
    if (!h || h.frozen) skipped.push({ mint, why: h ? "frozen" : "not held" });
    else items.push({ kind: "burn", label: labels[mint] ?? mint.slice(0, 4), mint: new PublicKey(mint), account: h.account, program: h.program, amount: BigInt(h.amountRaw) });
  }
  return { items, skipped };
}

/**
 * Pass 1 (probe): simulate each packed transaction with sold accounts left open,
 * and read what each sale leaves behind. Pass 2: repack with a burn for any
 * leftover, then simulate the final transactions.
 */
async function run(sellMints: string[], burnMints: string[], labels: Record<string, string> = {}) {
  if (!owner) throw new Error("loadAccounts first");
  const blockhash = await latestBlockhash();
  const { items, skipped } = itemsFor(sellMints, burnMints, labels);

  const probe = pack(items, owner, blockhash);
  const leftovers: Array<{ label: string; remainder: string }> = [];
  const probeFailures: Array<{ items: string[]; err: unknown }> = [];
  for (const p of probe.packed) {
    const sells = p.items.filter((i): i is SellItem => i.kind === "sell");
    const open = compile(p.items, owner, blockhash, { closeSold: false });
    if (!open) continue;
    const sim = await simulate(open.message, sells.map((s) => s.account.toBase58()));
    if (!sim.ok) {
      probeFailures.push({ items: p.items.map((i) => i.label), err: sim.err });
      continue;
    }
    for (const s of sells) {
      const left = BigInt(sim.after[s.account.toBase58()] ?? "0");
      if (left > 0n) {
        s.remainder = left;
        leftovers.push({ label: s.label, remainder: left.toString() });
      }
    }
  }

  const { packed, tooBig } = pack(items, owner, blockhash);
  const transactions = [];
  for (const p of packed) {
    const sim = await simulate(p.message);
    transactions.push({
      sells: p.items.filter((i) => i.kind === "sell").map((i) => i.label),
      burns: p.items.filter((i) => i.kind === "burn").map((i) => i.label),
      bytes: p.bytes,
      accounts: p.accounts,
      ok: sim.ok,
      unitsConsumed: sim.unitsConsumed,
      err: sim.ok ? null : sim.err,
      logsTail: sim.ok ? [] : sim.logsTail,
    });
  }
  return {
    transactions,
    leftovers,
    probeFailures,
    tooBig: tooBig.map((i) => i.label),
    skipped,
    expectedLamports: items.reduce((s, i) => s + (i.kind === "sell" ? i.build.outLamports : 0n), 0n).toString(),
  };
}

/** Simulate a single item alone (to find which one breaks a packed transaction). */
async function runOne(mint: string, kind: "sell" | "burn") {
  if (!owner) throw new Error("loadAccounts first");
  const { items } = kind === "sell" ? itemsFor([mint], [], {}) : itemsFor([], [mint], {});
  if (!items.length) return { ok: false, err: "no item" };
  const p = compile(items, owner, await latestBlockhash());
  if (!p) return { ok: false, err: "compile failed" };
  const sim = await simulate(p.message);
  return { bytes: p.bytes, accounts: p.accounts, ...sim };
}

function buildSummary() {
  return [...builds.entries()].map(([mint, b]) => ({
    mint,
    ok: b.ok,
    maxAccounts: b.maxAccounts,
    route: b.ok ? b.build.route : null,
    outLamports: b.ok ? b.build.outLamports.toString() : null,
    error: b.ok ? null : b.error,
  }));
}

declare global {
  interface Window {
    longtailLab: unknown;
  }
}
window.longtailLab = { loadAccounts, fetchBuilds, run, runOne, buildSummary };
document.getElementById("status")!.textContent = "Ready. Simulation only: no wallet, no signing.";
