// Batch test page: (1) stress-test how Phantom handles one approval for many
// transactions, using do-nothing transactions the user is asked to reject;
// (2) a real cleanup of tokens the user ticks, sold or burned in as few
// transactions as fit, approved once.
import "./styles.css";
import { PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { fetchHoldings, fetchMintSupplies, fetchTokenAccounts, LAMPORTS_PER_SOL, type Holding as CgHolding } from "./api";
import { splitByScope } from "./scope";
import { computeUnitLimitIx, computeUnitPriceIx } from "./tx/instructions";
import { approvalBatches, finalTransactions, fetchRoutes, loadHoldings, planCleanup, type Plan } from "./tx/plan";
import { latestBlockhash } from "./tx/simulate";

interface PhantomProvider {
  isPhantom?: boolean;
  publicKey: { toBase58(): string } | null;
  connect(): Promise<{ publicKey: { toBase58(): string } }>;
  signAndSendAllTransactions(
    txs: VersionedTransaction[],
    opts?: { skipPreflight?: boolean; maxRetries?: number },
  ): Promise<{ signatures: string[] }>;
}
declare global {
  interface Window {
    phantom?: { solana?: PhantomProvider };
    __longtailResults?: unknown;
  }
}

const root = document.getElementById("root")!;
const results: Record<string, unknown> = { page: "batch-test", startedAt: new Date().toISOString() };
window.__longtailResults = results;

// --- tiny DOM helpers (all untrusted text goes through textContent) ---
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const k of kids) node.append(k);
  return node;
}
const sol = (lamports: bigint | number) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(6);
const say = (target: HTMLElement, text: string, cls = "") => {
  target.textContent = text;
  target.className = cls;
};

// --- layout ---
root.append(
  el("header", {}, el("h1", { textContent: "longtail batch test" }), el("p", { className: "tag", textContent: "Test page. Real transactions in step 3. Nothing happens without your approval in Phantom." })),
);
const connectBox = el("section");
const stressBox = el("section");
const realBox = el("section");
const resultsBox = el("section");
root.append(connectBox, stressBox, realBox, resultsBox);

// --- 1. connect ---
let provider: PhantomProvider | null = null;
let wallet: PublicKey | null = null;
const connectStatus = el("p");
const connectBtn = el("button", { textContent: "Connect Phantom" });
connectBox.append(el("h2", { textContent: "1. Connect" }), connectBtn, connectStatus);
connectBtn.onclick = async () => {
  provider = window.phantom?.solana?.isPhantom ? window.phantom.solana : null;
  if (!provider) return say(connectStatus, "Phantom not found in this browser.", "error");
  try {
    const { publicKey } = await provider.connect();
    wallet = new PublicKey(publicKey.toBase58());
    results.wallet = wallet.toBase58();
    say(connectStatus, `Connected: ${wallet.toBase58()}`);
    stressBtn.disabled = false;
    loadBtn.disabled = false;
  } catch (e) {
    say(connectStatus, `Connection refused: ${String((e as Error).message ?? e)}`, "error");
  }
};

// --- 2. stress test: one approval for N do-nothing transactions ---
const sizeSelect = el("select");
for (const n of [20, 25, 30, 40, 50, 100, 200]) sizeSelect.append(el("option", { value: String(n), textContent: `${n} transactions` }));
const stressBtn = el("button", { textContent: "Ask Phantom to approve them", disabled: true });
const stressStatus = el("p");
const stressLog: Array<Record<string, unknown>> = [];
results.stress = stressLog;
stressBox.append(
  el("h2", { textContent: "2. Stress test (press Reject in Phantom)" }),
  el("p", {
    className: "muted",
    textContent:
      "Builds do-nothing transactions (compute-budget settings only) and asks Phantom to approve them all at once. Press Reject. If you approve by mistake, each costs about 0.000005 SOL in network fees and does nothing else.",
  }),
  sizeSelect,
  stressBtn,
  stressStatus,
);
stressBtn.onclick = async () => {
  if (!provider || !wallet) return;
  const n = Number(sizeSelect.value);
  stressBtn.disabled = true;
  say(stressStatus, `Building ${n} do-nothing transactions…`);
  const blockhash = await latestBlockhash();
  const txs = Array.from({ length: n }, (_, i) =>
    new VersionedTransaction(
      new TransactionMessage({
        payerKey: wallet!,
        recentBlockhash: blockhash,
        // A distinct price per transaction so no two are identical.
        instructions: [computeUnitLimitIx(1_000), computeUnitPriceIx(BigInt(i + 1))],
      }).compileToV0Message(),
    ),
  );
  say(stressStatus, `Waiting for Phantom (${n} transactions)…`);
  const t0 = performance.now();
  const entry: Record<string, unknown> = { n };
  try {
    const { signatures } = await provider.signAndSendAllTransactions(txs);
    entry.outcome = "approved";
    entry.signatures = signatures.length;
  } catch (e) {
    const err = e as { code?: number; message?: string };
    entry.outcome = err.code === 4001 ? "rejected by user" : "error";
    entry.code = err.code ?? null;
    entry.message = String(err.message ?? e).slice(0, 300);
  }
  entry.seconds = Math.round((performance.now() - t0) / 100) / 10;
  stressLog.push(entry);
  say(stressStatus, `${n}: ${entry.outcome}${entry.message ? ` (${entry.message})` : ""} after ${entry.seconds}s`);
  stressBtn.disabled = false;
  renderResults();
};

// --- 3. real cleanup of ticked tokens ---
const loadBtn = el("button", { textContent: "Load my tokens", disabled: true });
const listBox = el("div");
const prepBtn = el("button", { textContent: "Prepare", disabled: true });
const progress = el("progress", { max: 1, value: 0 });
const stage = el("p", { className: "muted" });
const summary = el("div");
const approveBtn = el("button", { textContent: "Approve in Phantom", disabled: true });
const sendStatus = el("div");
realBox.append(
  el("h2", { textContent: "3. Real cleanup" }),
  el("p", {
    className: "muted",
    textContent:
      "Tick tokens you are happy to lose. Each is sold for SOL if it can be, otherwise burned, and its account closed so the deposit returns to you. This cannot be undone.",
  }),
  loadBtn,
  listBox,
  prepBtn,
  progress,
  stage,
  summary,
  approveBtn,
  sendStatus,
);

const labels = new Map<string, string>();
let ticked = new Set<string>();
let plan: Plan | null = null;

loadBtn.onclick = async () => {
  if (!wallet) return;
  loadBtn.disabled = true;
  say(stage, "Loading token accounts and CoinGecko data…");
  const owner = wallet.toBase58();
  const [accounts, cg] = await Promise.all([fetchTokenAccounts(owner), fetchHoldings(owner).catch(() => [] as CgHolding[])]);
  const zeroDec = [...new Set(accounts.filter((a) => a.decimals === 0).map((a) => a.mint))];
  const supplies = await fetchMintSupplies(zeroDec).catch(() => new Map<string, string>());
  const known = new Set(cg.filter((h) => h.name || h.symbol || h.coingeckoId || h.valueUsd !== null || h.reserveUsd !== null).map((h) => h.address));
  const { fungible } = splitByScope(accounts, supplies, cg.length ? known : null);
  const byMint = new Map(cg.map((h) => [h.address, h]));
  const rows = fungible
    .filter((a) => a.amountRaw !== "0" && !a.frozen)
    .map((a) => ({ a, h: byMint.get(a.mint) }))
    .sort((x, y) => (y.h?.valueUsd ?? -1) - (x.h?.valueUsd ?? -1));
  const table = el("table");
  table.append(el("tr", {}, el("th", { textContent: "" }), el("th", { textContent: "Token" }), el("th", { textContent: "Value (USD)" })));
  for (const { a, h } of rows) {
    const name = `${(h?.symbol ?? "—").slice(0, 16)} ${(h?.name ?? "").slice(0, 24)}`.trim();
    labels.set(a.mint, name);
    const box = el("input", { type: "checkbox" });
    box.onchange = () => {
      if (box.checked) ticked.add(a.mint);
      else ticked.delete(a.mint);
      prepBtn.textContent = `Prepare (${ticked.size} tokens)`;
      prepBtn.disabled = ticked.size === 0;
    };
    table.append(
      el("tr", { title: a.mint }, el("td", {}, box), el("td", { textContent: name }), el("td", { textContent: h?.valueUsd == null ? "—" : `$${h.valueUsd.toFixed(4)}` })),
    );
  }
  listBox.replaceChildren(table, el("p", { className: "muted", textContent: "Data provided by CoinGecko" }));
  say(stage, `${rows.length} fungible tokens. Tick the ones to clean up.`);
};

prepBtn.onclick = async () => {
  if (!wallet) return;
  prepBtn.disabled = true;
  approveBtn.disabled = true;
  const mints = [...ticked];
  const owner = wallet.toBase58();
  const holdings = await loadHoldings(owner);
  progress.max = mints.length;
  progress.value = 0;
  const t0 = performance.now();
  say(stage, `Finding sale routes (0 of ${mints.length})…`);
  const routes = await fetchRoutes(owner, holdings, mints, (done, total) => {
    progress.value = done;
    say(stage, `Finding sale routes (${done} of ${total})…`);
  });
  plan = await planCleanup(wallet, holdings, routes, mints, 20_000n, (s) => say(stage, `${s}…`));
  const prepSeconds = Math.round((performance.now() - t0) / 1000);
  const ok = plan.transactions.filter((t) => t.sim.ok);
  const feeLamports = BigInt(ok.length) * 5_000n + ok.reduce((s, t) => s + BigInt(Math.ceil(((t.sim.unitsConsumed ?? 0) * 1.2 + 10_000) * 25_000 / 1e6)), 0n);
  results.prepared = {
    tokens: mints.length,
    sells: plan.sells.length,
    burns: plan.burns.length,
    transactions: plan.transactions.length,
    passedSimulation: ok.length,
    leftovers: plan.leftovers.length,
    skipped: plan.skipped,
    expectedSol: sol(plan.expectedLamports),
    depositSol: sol(plan.depositLamports),
    feeSol: sol(feeLamports),
    prepSeconds,
  };
  const name = (m: string) => labels.get(m) ?? m.slice(0, 6);
  const list = el("ol");
  plan.transactions.forEach((t) => {
    const sells = t.items.filter((i) => i.kind === "sell").map((i) => name(i.mint.toBase58()));
    const burns = t.items.filter((i) => i.kind === "burn").map((i) => name(i.mint.toBase58()));
    list.append(
      el("li", {
        textContent: `${t.sim.ok ? "" : "[FAILED SIMULATION, excluded] "}sell ${sells.join(", ") || "none"}; burn ${burns.join(", ") || "none"}`,
      }),
    );
  });
  summary.replaceChildren(
    el("p", {
      textContent: `${plan.sells.length} to sell, ${plan.burns.length} to burn, in ${ok.length} transaction(s) (prepared in ${prepSeconds}s). You get back about ${sol(plan.expectedLamports)} SOL from sales + ${sol(plan.depositLamports)} SOL of deposits, minus about ${sol(feeLamports)} SOL in fees.`,
    }),
    list,
  );
  const approvals = approvalBatches(plan).length;
  approveBtn.textContent =
    approvals > 1 ? `Approve in Phantom (${ok.length} transactions, ${approvals} approvals)` : `Approve in Phantom (${ok.length} transactions)`;
  approveBtn.disabled = ok.length === 0;
  prepBtn.disabled = false;
  say(stage, "Ready. Check the list, then approve.");
  renderResults();
};

approveBtn.onclick = async () => {
  if (!provider || !wallet || !plan) return;
  approveBtn.disabled = true;
  const batches = approvalBatches(plan);
  const send: Record<string, unknown> = { approvals: batches.length, transactions: batches.flat().length, batches: [] as unknown[] };
  results.send = send;
  const allSignatures: string[] = [];
  for (let b = 0; b < batches.length; b++) {
    const label = batches.length > 1 ? ` (approval ${b + 1} of ${batches.length})` : "";
    say(sendStatus, `Building with a fresh blockhash${label}…`);
    const { txs } = await finalTransactions(wallet, batches[b]);
    say(sendStatus, `Waiting for Phantom: ${txs.length} transactions${label}…`);
    const t0 = performance.now();
    const entry: Record<string, unknown> = { transactions: txs.length };
    (send.batches as unknown[]).push(entry);
    try {
      const { signatures } = await provider.signAndSendAllTransactions(txs, { maxRetries: 3 });
      entry.approvalSeconds = Math.round((performance.now() - t0) / 100) / 10;
      entry.signatures = signatures;
      allSignatures.push(...signatures);
    } catch (e) {
      const err = e as { code?: number; message?: string };
      entry.outcome = err.code === 4001 ? "rejected by user" : "error";
      entry.message = String(err.message ?? e).slice(0, 300);
      say(sendStatus, `${entry.outcome}: ${entry.message}`, "error");
      break; // stop here; nothing further is sent
    }
  }
  if (!allSignatures.length) return renderResults();
  say(sendStatus, `${allSignatures.length} sent. Confirming…`);
  const statuses = await confirmAll(allSignatures);
  send.statuses = statuses;
  const landed = statuses.filter((s) => s.status === "confirmed" || s.status === "finalized").length;
  const failed = statuses.filter((s) => s.status === "failed");
  sendStatus.replaceChildren(
    el("p", { textContent: `${landed} of ${allSignatures.length} confirmed${failed.length ? `, ${failed.length} failed` : ""}.` }),
    ...allSignatures.map((s, i) =>
      el("p", {}, el("a", { href: `https://solscan.io/tx/${s}`, target: "_blank", rel: "noopener noreferrer", textContent: `Transaction ${i + 1}` }), ` ${statuses[i]?.status ?? "?"}`),
    ),
  );
  renderResults();
};

async function confirmAll(signatures: string[]) {
  const status: Array<{ status: string; err: unknown }> = signatures.map(() => ({ status: "pending", err: null }));
  for (let round = 0; round < 30 && status.some((s) => s.status === "pending"); round++) {
    await new Promise((r) => setTimeout(r, 2000));
    for (let i = 0; i < signatures.length; i += 100) {
      const res = await fetch("/api/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getSignatureStatuses",
          params: [signatures.slice(i, i + 100), { searchTransactionHistory: true }],
        }),
      });
      const body = (await res.json()) as { result?: { value: Array<{ err: unknown; confirmationStatus?: string } | null> } };
      body.result?.value.forEach((v, j) => {
        if (!v) return;
        status[i + j] = { status: v.err ? "failed" : (v.confirmationStatus ?? "processed"), err: v.err };
      });
    }
  }
  return status;
}

// --- results ---
const resultsPre = el("pre");
const copyBtn = el("button", { textContent: "Copy results" });
copyBtn.onclick = () => navigator.clipboard.writeText(JSON.stringify(results, null, 2));
resultsBox.append(el("h2", { textContent: "Results" }), el("p", { className: "muted", textContent: "Paste these back into the chat." }), copyBtn, resultsPre);
function renderResults() {
  resultsPre.textContent = JSON.stringify(results, null, 2);
}
renderResults();
