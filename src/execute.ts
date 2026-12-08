// Batch test page: (1) stress-test how Phantom handles one approval for many
// transactions, using do-nothing transactions the user is asked to reject;
// (2) a real cleanup of tokens the user ticks, sold or burned in as few
// transactions as fit, approved once.
import "./styles.css";
import { PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { fetchHoldings, fetchMintSupplies, fetchTokenAccounts, LAMPORTS_PER_SOL, type Holding as CgHolding } from "./api";
import { splitByScope } from "./scope";
import { computeUnitLimitIx, computeUnitPriceIx } from "./tx/instructions";
import type { Item } from "./tx/pack";
import {
  approvalBatches,
  MAX_TXS_PER_APPROVAL,
  buildProbe,
  finalTransactions,
  fetchRoutes,
  loadHoldings,
  planCleanup,
  probeRecipes,
  SKIP_ROUTE_BELOW_USD,
  type FinalBatch,
  type Plan,
  type PlannedTx,
} from "./tx/plan";
import { latestBlockhash } from "./tx/simulate";
import { COMPUTE_BUDGET_PROGRAM, JUPITER_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./tx/instructions";

interface PhantomProvider {
  isPhantom?: boolean;
  publicKey: { toBase58(): string } | null;
  connect(): Promise<{ publicKey: { toBase58(): string } }>;
  signAndSendAllTransactions(
    txs: VersionedTransaction[],
    opts?: { skipPreflight?: boolean; maxRetries?: number },
  ): Promise<{ signatures: Array<string | null> }>;
  signTransaction(tx: VersionedTransaction): Promise<VersionedTransaction>;
  signAndSendTransaction(tx: VersionedTransaction, opts?: { maxRetries?: number }): Promise<{ signature: string }>;
  signAllTransactions(txs: VersionedTransaction[]): Promise<VersionedTransaction[]>;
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
const checkAllBtn = el("button", { textContent: "Check in Phantom: all at once", disabled: true });
const checkEachBtn = el("button", { textContent: "Check in Phantom: one at a time", disabled: true });
const ladderBtn = el("button", { textContent: "Check in Phantom: batch sizes", disabled: true });
const checkStatus = el("div");
const probeMethod = el("select");
probeMethod.append(
  el("option", { value: "sign", textContent: "Sign only: nothing is sent" }),
  el("option", { value: "send", textContent: "Sign and send: press Cancel, approving really sends" }),
);
const probeSet = el("select");
probeSet.append(
  el("option", { value: "3", textContent: "Set 3: how much room Phantom needs" }),
  el("option", { value: "2", textContent: "Set 2: size, two sales, multi-pool routes" }),
  el("option", { value: "1", textContent: "Set 1: one ingredient at a time" }),
);
const probeBtn = el("button", { textContent: "Probe Phantom's warning", disabled: true });
const probeStatus = el("div");
const methodSelect = el("select");
methodSelect.append(
  el("option", { value: "phantom", textContent: "Phantom signs and sends" }),
  el("option", { value: "longtail", textContent: "Phantom signs, longtail checks and sends" }),
);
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
  el("h3", { textContent: "Check first (sends nothing)" }),
  el("p", {
    className: "muted",
    textContent:
      "Phantom asks you to sign, shows its warnings, and you press Cancel. Even if you approve, this page throws the signature away and sends nothing. After each one, say which warning Phantom showed.",
  }),
  checkAllBtn,
  checkEachBtn,
  ladderBtn,
  checkStatus,
  el("h3", { textContent: "Probe: which ingredient sets off the warning" }),
  el("p", {
    className: "muted",
    textContent:
      "Up to 8 small transactions, each changing one thing: empty, one burn, one sale, with and without the data limit, many burns, the largest planned transaction. Press Cancel on each and say which warning Phantom showed.",
  }),
  probeSet,
  probeMethod,
  probeBtn,
  probeStatus,
  el("h3", { textContent: "Send for real" }),
  methodSelect,
  approveBtn,
  sendStatus,
);

const labels = new Map<string, string>();
let ticked = new Set<string>();
let plan: Plan | null = null;
/** CoinGecko value per mint, from the last load; used to skip route requests for worthless tokens. */
let cgValue = new Map<string, number | null>();
/** Planned transactions not yet sent; a retry sends only these. */
let remaining: PlannedTx[] = [];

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
  cgValue = new Map(cg.map((h) => [h.address, h.valueUsd]));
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

/** What a planned transaction holds, for the results JSON (mints are public; labels are untrusted text). */
function describeTx(t: PlannedTx, i: number) {
  const pick = (kind: "sell" | "burn") =>
    t.items.filter((x) => x.kind === kind).map((x) => ({ mint: x.mint.toBase58(), label: labels.get(x.mint.toBase58()) ?? "" }));
  return {
    n: i + 1,
    sells: pick("sell"),
    burns: pick("burn"),
    bytes: t.bytes,
    accounts: t.accounts,
    units: t.sim.unitsConsumed,
    loadedBytes: t.sim.loadedBytes,
    simulated: t.sim.ok ? "ok" : "failed",
    ...(t.sim.ok ? {} : { err: t.sim.err, logs: t.sim.logsTail }),
  };
}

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
  const skip = new Set(mints.filter((m) => {
    const v = cgValue.get(m);
    return v !== undefined && v !== null && v < SKIP_ROUTE_BELOW_USD;
  }));
  const routes = await fetchRoutes(
    owner,
    holdings,
    mints,
    (done, total) => {
      progress.value = done;
      say(stage, `Finding sale routes (${done} of ${total})…`);
    },
    { skip },
  );
  const routeSeconds = Math.round((performance.now() - t0) / 1000);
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
    converted: plan.converted,
    tooBig: plan.tooBig,
    expectedSol: sol(plan.expectedLamports),
    depositSol: sol(plan.depositLamports),
    feeSol: sol(feeLamports),
    prepSeconds,
    routeSeconds,
    routeRequests: mints.length - skip.size,
    skippedRouteRequests: skip.size,
    preparedAt: new Date().toISOString(),
    txs: plan.transactions.map((t, i) => describeTx(t, i)),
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
      textContent: `${plan.sells.length} to sell, ${plan.burns.length} to burn, in ${ok.length} transaction(s) (prepared in ${prepSeconds}s).${plan.converted.length ? ` ${plan.converted.length} couldn't be sold and will be burned.` : ""}${plan.skipped.length ? ` ${plan.skipped.length} left alone (see results).` : ""} You get back about ${sol(plan.expectedLamports)} SOL from sales + ${sol(plan.depositLamports)} SOL of deposits, minus about ${sol(feeLamports)} SOL in fees.`,
    }),
    list,
  );
  const approvals = approvalBatches(plan).length;
  approveBtn.textContent =
    approvals > 1 ? `Approve in Phantom (${ok.length} transactions, ${approvals} approvals)` : `Approve in Phantom (${ok.length} transactions)`;
  remaining = ok;
  approveBtn.textContent = "Approve in Phantom";
  approveBtn.disabled = ok.length === 0;
  checkAllBtn.disabled = ok.length === 0;
  probeBtn.disabled = ok.length === 0;
  ladderBtn.disabled = ok.length === 0;
  checkEachBtn.disabled = ok.length === 0;
  prepBtn.disabled = false;
  say(stage, "Ready. Check the list, then approve.");
  renderResults();
};

// --- checks: Phantom shows its warnings, nothing is sent ---
const checks: Array<Record<string, unknown>> = [];
results.checks = checks;
const WARNINGS = ["Red: could be malicious", "Failed to simulate", "Yellow only: domain is new", "No warning"];
const busy = (on: boolean) => {
  for (const b of [checkAllBtn, checkEachBtn, ladderBtn, probeBtn, approveBtn, prepBtn]) b.disabled = on;
};

/** Ask the user a question on the page; resolves with the button they press. */
function ask(target: HTMLElement, question: string, options: string[]): Promise<string> {
  return new Promise((resolve) => {
    const row = el("p", {}, `${question} `);
    for (const o of options) {
      const btn = el("button", { textContent: o });
      btn.onclick = () => {
        row.remove();
        resolve(o);
      };
      row.append(btn);
    }
    target.append(row);
  });
}

const errInfo = (e: unknown) => {
  const err = e as { code?: number; message?: string };
  return { outcome: err.code === 4001 ? "cancelled" : "error", message: String(err.message ?? e).slice(0, 300) };
};
const dropInfo = (fb: FinalBatch) => fb.dropped.map((d) => ({ why: d.why, err: d.sim?.err ?? null, logs: d.sim?.logsTail ?? [] }));

checkAllBtn.onclick = async () => {
  if (!provider || !wallet || !plan) return;
  busy(true);
  const batch = approvalBatches(plan)[0] ?? [];
  say(checkStatus, `Final simulation of ${batch.length} transactions…`);
  const fb = await finalTransactions(wallet, batch);
  const entry: Record<string, unknown> = { mode: "all at once", transactions: fb.ready.length, dropped: dropInfo(fb), requestedAt: new Date().toISOString() };
  checks.push(entry);
  say(checkStatus, `Phantom is asking to sign ${fb.ready.length} transactions. Note any warning, then press Cancel.`);
  const t0 = performance.now();
  try {
    await provider.signAllTransactions(fb.ready.map((f) => f.tx));
    entry.outcome = "signed, discarded, nothing sent";
  } catch (e) {
    Object.assign(entry, errInfo(e));
  }
  entry.seconds = Math.round((performance.now() - t0) / 100) / 10;
  say(checkStatus, "");
  entry.warning = await ask(checkStatus, "Which warning did Phantom show?", WARNINGS);
  say(checkStatus, `Recorded: ${entry.warning}.`);
  busy(false);
  renderResults();
};

checkEachBtn.onclick = async () => {
  if (!provider || !wallet || !plan) return;
  busy(true);
  const all = approvalBatches(plan).flat();
  const entry: Record<string, unknown> = { mode: "one at a time", startedAt: new Date().toISOString(), each: [] as unknown[] };
  checks.push(entry);
  const each = entry.each as Array<Record<string, unknown>>;
  const name = (m: string) => labels.get(m) ?? m.slice(0, 6);
  for (let i = 0; i < all.length; i++) {
    const t = all[i];
    const n = plan.transactions.indexOf(t) + 1;
    const contents = `sell ${t.items.filter((x) => x.kind === "sell").map((x) => name(x.mint.toBase58())).join(", ") || "none"}; burn ${t.items.filter((x) => x.kind === "burn").map((x) => name(x.mint.toBase58())).join(", ") || "none"}`;
    say(checkStatus, `Transaction ${i + 1} of ${all.length}: final simulation…`);
    // A fresh blockhash per transaction, so a slow check can't leave later ones expired.
    const fb = await finalTransactions(wallet, [t]);
    const row: Record<string, unknown> = { n, bytes: fb.ready[0]?.packed.bytes ?? t.bytes, loadedBytes: fb.ready[0]?.sim.loadedBytes ?? null };
    each.push(row);
    if (!fb.ready.length) {
      row.dropped = dropInfo(fb);
      continue;
    }
    say(checkStatus, `Transaction ${i + 1} of ${all.length} (${contents}). Note any warning in Phantom, then press Cancel.`);
    try {
      await provider.signTransaction(fb.ready[0].tx);
      row.outcome = "signed, discarded, nothing sent";
    } catch (e) {
      Object.assign(row, errInfo(e));
    }
    say(checkStatus, "");
    const answer = await ask(checkStatus, `Transaction ${i + 1} of ${all.length}: which warning did Phantom show?`, [...WARNINGS, "Stop checking"]);
    if (answer === "Stop checking") break;
    row.warning = answer;
    renderResults();
  }
  const red = each.filter((r) => r.warning === WARNINGS[0]).length;
  say(checkStatus, `Checked ${each.length}. Red warning on ${red}.`);
  busy(false);
  renderResults();
};

/** Do-nothing transactions like the stress test's; a unique price keeps each one distinct. */
function emptyTxs(owner: PublicKey, blockhash: string, n: number): VersionedTransaction[] {
  return Array.from(
    { length: n },
    (_, i) =>
      new VersionedTransaction(
        new TransactionMessage({
          payerKey: owner,
          recentBlockhash: blockhash,
          instructions: [computeUnitLimitIx(1_000), computeUnitPriceIx(BigInt(i + 1))],
        }).compileToV0Message(),
      ),
  );
}

/**
 * 7 Dec: 20 capped transactions (all under 950 bytes) were flagged together,
 * though transactions that size are clean alone. Step the batch size up, sign
 * only, to find how many real transactions Phantom accepts in one approval.
 */
ladderBtn.onclick = async () => {
  if (!provider || !wallet || !plan) return;
  busy(true);
  const all = approvalBatches(plan).flat();
  const steps: Array<{ label: string; n: number; empty?: boolean }> = [
    { label: "20 empty transactions", n: 20, empty: true },
    ...[1, 2, 4, 8, 12, 16].filter((n) => n <= all.length).map((n) => ({ label: `first ${n} real transaction${n > 1 ? "s" : ""}`, n })),
  ];
  const run: Record<string, unknown> = { mode: "batch sizes", startedAt: new Date().toISOString(), each: [] as unknown[] };
  checks.push(run);
  const each = run.each as Array<Record<string, unknown>>;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    say(checkStatus, `Step ${i + 1} of ${steps.length}: building ${st.label}…`);
    const row: Record<string, unknown> = { step: st.label };
    each.push(row);
    let txs: VersionedTransaction[];
    if (st.empty) {
      txs = emptyTxs(wallet, await latestBlockhash(), st.n);
    } else {
      const fb = await finalTransactions(wallet, all.slice(0, st.n));
      txs = fb.ready.map((f) => f.tx);
      row.dropped = fb.dropped.length;
      row.maxBytes = Math.max(...fb.ready.map((f) => f.packed.bytes));
    }
    row.transactions = txs.length;
    say(checkStatus, `Step ${i + 1} of ${steps.length}: Phantom is asking to sign ${st.label}. Note the warning, then press Cancel.`);
    try {
      await provider.signAllTransactions(txs);
      row.outcome = "signed, discarded, nothing sent";
    } catch (e) {
      Object.assign(row, errInfo(e));
    }
    say(checkStatus, "");
    const answer = await ask(checkStatus, `Step ${i + 1} of ${steps.length} (${st.label}): which warning?`, [...WARNINGS, "Stop"]);
    if (answer === "Stop") break;
    row.warning = answer;
    renderResults();
  }
  say(checkStatus, `Batch sizes: ${each.filter((r) => r.warning).length} steps recorded.`);
  busy(false);
  renderResults();
};

// --- probe: one ingredient at a time ---
const PROGRAM_NAMES: Record<string, string> = {
  [COMPUTE_BUDGET_PROGRAM.toBase58()]: "ComputeBudget",
  [TOKEN_PROGRAM.toBase58()]: "Token",
  [TOKEN_2022_PROGRAM.toBase58()]: "Token-2022",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "AssociatedToken",
  [JUPITER_PROGRAM.toBase58()]: "Jupiter",
};
const probes: Array<Record<string, unknown>> = [];
results.probes = probes;

probeBtn.onclick = async () => {
  if (!provider || !wallet || !plan) return;
  busy(true);
  const name = (i: Item) => labels.get(i.mint.toBase58()) ?? i.mint.toBase58().slice(0, 6);
  const list = probeRecipes(plan, wallet, await latestBlockhash(), name, Number(probeSet.value) as 1 | 2 | 3);
  const sending = probeMethod.value === "send";
  const run: Record<string, unknown> = { set: probeSet.value, method: probeMethod.value, startedAt: new Date().toISOString(), each: [] as unknown[] };
  probes.push(run);
  const each = run.each as Array<Record<string, unknown>>;
  for (let i = 0; i < list.length; i++) {
    const pr = list[i];
    say(probeStatus, `Probe ${i + 1} of ${list.length}: building…`);
    const built = await buildProbe(wallet, pr.items, pr.opts);
    const row: Record<string, unknown> = {
      id: pr.id,
      tokens: pr.items.map((x) => ({ kind: x.kind, label: name(x), ...(x.kind === "sell" ? { route: x.build.route } : {}) })),
    };
    each.push(row);
    if (!built) {
      row.error = "could not build";
      continue;
    }
    Object.assign(row, {
      bytes: built.bytes,
      accounts: built.accounts,
      programs: built.programs.map((p) => PROGRAM_NAMES[p] ?? p),
      simulated: built.sim.ok ? "ok" : "failed",
      loadedBytes: built.sim.loadedBytes,
    });
    say(probeStatus, `Probe ${i + 1} of ${list.length}: ${pr.what}. Note Phantom's warning, then press Cancel.`);
    try {
      if (sending) {
        const { signature } = await provider.signAndSendTransaction(built.tx);
        row.outcome = "approved and SENT";
        row.signature = signature;
      } else {
        await provider.signTransaction(built.tx);
        row.outcome = "signed, discarded, nothing sent";
      }
    } catch (e) {
      Object.assign(row, errInfo(e));
    }
    say(probeStatus, "");
    const answer = await ask(probeStatus, `Probe ${i + 1} of ${list.length} (${pr.what}): which warning?`, [...WARNINGS, "Stop"]);
    if (answer === "Stop") break;
    row.warning = answer;
    renderResults();
  }
  say(probeStatus, `Done: ${each.filter((r) => r.warning).length} probes recorded. Copy the results below.`);
  busy(false);
  renderResults();
};

// --- send for real ---
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Submit one signed transaction through our RPC proxy with preflight on.
 * The upstream provider limits how fast transactions can be submitted and
 * answers 429 in plain text: wait and retry. Never throws, so one failure
 * can't stop the transactions after it.
 */
async function sendSigned(tx: VersionedTransaction): Promise<{ signature?: string; error?: string }> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "sendTransaction",
    // Preflight on: the node simulates once more and refuses anything that would fail.
    params: [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 5 }],
  });
  for (let attempt = 0; attempt < 6; attempt++) {
    let res: Response;
    try {
      res = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body });
    } catch (e) {
      return { error: `network: ${String(e).slice(0, 120)}` };
    }
    if (res.status === 429) {
      await sleep(1_000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { result?: string; error?: { message?: string } };
      return parsed.result ? { signature: parsed.result } : { error: String(parsed.error?.message ?? `HTTP ${res.status}`).slice(0, 300) };
    } catch {
      return { error: `HTTP ${res.status}: ${text.slice(0, 120)}` };
    }
  }
  return { error: "still rate limited after 6 tries" };
}

approveBtn.onclick = async () => {
  if (!provider || !wallet || !plan || !remaining.length) return;
  busy(true);
  const method = methodSelect.value;
  const batches: PlannedTx[][] = [];
  for (let i = 0; i < remaining.length; i += MAX_TXS_PER_APPROVAL) batches.push(remaining.slice(i, i + MAX_TXS_PER_APPROVAL));
  const send: Record<string, unknown> = { method, approvals: batches.length, transactions: remaining.length, batches: [] as unknown[] };
  const sends = (results.sends ??= []) as unknown[];
  sends.push(send);
  const allSignatures: string[] = [];
  const sentTxs = new Set<PlannedTx>();
  for (let b = 0; b < batches.length; b++) {
    const label = batches.length > 1 ? ` (approval ${b + 1} of ${batches.length})` : "";
    say(sendStatus, `Final simulation${label}…`);
    const fb = await finalTransactions(wallet, batches[b]);
    const entry: Record<string, unknown> = {
      transactions: fb.ready.length,
      dropped: dropInfo(fb),
      blockhashFetchedAt: fb.blockhash.fetchedAt,
      lastValidBlockHeight: fb.blockhash.lastValidBlockHeight,
    };
    (send.batches as unknown[]).push(entry);
    if (!fb.ready.length) continue;
    const txs = fb.ready.map((f) => f.tx);
    say(sendStatus, `Waiting for Phantom: ${txs.length} transactions${label}. Approve within about a minute.`);
    entry.requestedAt = new Date().toISOString();
    const t0 = performance.now();
    try {
      if (method === "phantom") {
        const { signatures } = await provider.signAndSendAllTransactions(txs, { maxRetries: 3 });
        entry.approvalSeconds = Math.round((performance.now() - t0) / 100) / 10;
        entry.signatures = signatures;
        entry.notSentByPhantom = signatures.filter((x) => !x).length;
        signatures.forEach((x, i) => {
          if (!x) return;
          allSignatures.push(x);
          sentTxs.add(fb.ready[i].planned);
        });
      } else {
        const signed = await provider.signAllTransactions(txs);
        entry.approvalSeconds = Math.round((performance.now() - t0) / 100) / 10;
        const sent: Array<{ signature?: string; error?: string }> = [];
        entry.sent = sent; // filled as we go, so a failure part-way still shows what went out
        for (let i = 0; i < signed.length; i++) {
          say(sendStatus, `Sending ${i + 1} of ${signed.length}${label}…`);
          const r = await sendSigned(signed[i]);
          sent.push(r);
          if (r.signature) {
            allSignatures.push(r.signature);
            sentTxs.add(fb.ready[i].planned);
          }
          await sleep(250);
        }
      }
      entry.returnedAt = new Date().toISOString();
    } catch (e) {
      Object.assign(entry, errInfo(e));
      if (entry.outcome === "cancelled") {
        say(sendStatus, "Cancelled in Phantom. Nothing further is sent.", "error");
        break;
      }
      // Anything else: record it and carry on with the next approval.
    }
    renderResults();
  }
  remaining = remaining.filter((t) => !sentTxs.has(t));
  send.unsent = remaining.length;
  approveBtn.textContent = remaining.length ? `Retry ${remaining.length} unsent transaction(s)` : "Approve in Phantom";
  busy(false);
  approveBtn.disabled = remaining.length === 0;
  if (!allSignatures.length) {
    say(
      sendStatus,
      "Nothing was sent, so nothing was spent. If Phantom took more than about a minute to approve, the transactions' blockhash had expired. See the results below.",
      "error",
    );
    return renderResults();
  }
  say(sendStatus, `${allSignatures.length} sent. Confirming…`);
  const statuses = await confirmAll(allSignatures);
  send.signatures = allSignatures;
  send.statuses = statuses;
  send.confirmedAt = new Date().toISOString();
  const landed = statuses.filter((s) => s.status === "confirmed" || s.status === "finalized").length;
  const failed = statuses.filter((s) => s.status === "failed");
  sendStatus.replaceChildren(
    el("p", {
      textContent: `${landed} of ${allSignatures.length} confirmed${failed.length ? `, ${failed.length} failed` : ""}.${remaining.length ? ` ${remaining.length} not sent: press Retry to send them.` : ""}`,
    }),
    ...allSignatures.map((s, i) =>
      el("p", {}, el("a", { href: `https://solscan.io/tx/${s}`, target: "_blank", rel: "noopener noreferrer", textContent: `Transaction ${i + 1}` }), ` ${statuses[i]?.status ?? "?"}`),
    ),
  );
  renderResults();
};

/** "pending" after the last round means the network never saw it (it expires with its blockhash). */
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
      if (!res.ok) continue; // rate limited or upstream hiccup: try again next round
      const body = (await res.json().catch(() => ({}))) as { result?: { value: Array<{ err: unknown; confirmationStatus?: string } | null> } };
      body.result?.value.forEach((v, j) => {
        if (!v) return;
        status[i + j] = { status: v.err ? "failed" : (v.confirmationStatus ?? "processed"), err: v.err };
      });
    }
  }
  return status.map((s) => (s.status === "pending" ? { status: "not found after 60s", err: null } : s));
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
