// longtail: connect → prepare → choose (option 3, rug removal, with the dial)
// → review → confirm → send → receipt. Options 1 and 2 are placeholders.
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { isPubkey } from "../worker/validate";
import { PublicKey } from "@solana/web3.js";
import { fetchMintInfo, fetchTokenAccounts, fetchWallet, LAMPORTS_PER_SOL, type Holding as CgHolding } from "./api";
import { classify, selectedByDial, VERDICT_LABEL, type Dial, type Verdict } from "./classify";
import { fetchSignals } from "./signals";
import { RouteQueue } from "./routeQueue";
import { splitByScope } from "./scope";
import {
  finalTransactions,
  loadHoldings,
  MAX_TXS_PER_APPROVAL,
  planCleanup,
  SKIP_ROUTE_BELOW_USD,
  type Holding,
  type Plan,
  type PlannedTx,
} from "./tx/plan";
import { confirmAll, sendSigned } from "./tx/send";
import { sleep } from "./util";
import { phantom } from "./wallet";
import { GuideLines, SoundToggle } from "./GuideLines";
import { BurstDial, FanDial } from "./dial";

/** Two dial styles to compare: the fan on the main page, three bursts on /bursts. */
const DIAL_STYLE: "fan" | "bursts" = location.pathname.replace(/\/+$/, "") === "/bursts" ? "bursts" : "fan";

const MIN_SALE_LAMPORTS = 20_000n;
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
const TIER_ORDER: Record<Verdict, number> = { dead: 0, "probably-dead": 1, "unlikely-to-recover": 2, "not-classified": 3 };

interface Row {
  mint: string;
  /** Untrusted token metadata: rendered as text only, never as a link (rule 3). */
  label: string;
  lamports: number;
  valueUsd: number | null;
  verdict: Verdict;
  reasons: string[];
}

interface Prepared {
  owner: string;
  rows: Row[];
  empties: Row[];
  frozen: Row[];
  nftCount: number;
  collectibleCount: number;
  holdings: Map<string, Holding>;
  balance: number;
  solUsd: number | null;
}

interface Progress {
  label: string;
  done: number;
  total: number;
}

interface SendState {
  plan: Plan;
  remaining: PlannedTx[];
  sent: Array<{ tx: PlannedTx; signature: string }>;
  failed: Array<{ tx: PlannedTx; error: string }>;
  statuses: Map<string, string>;
  balanceBefore: number;
  balanceAfter: number | null;
}

type Phase =
  | { name: "connect" }
  | { name: "preparing"; progress: Progress }
  | { name: "ready" }
  | { name: "planning"; progress: Progress }
  | { name: "confirm"; plan: Plan }
  | { name: "sending"; progress: Progress }
  | { name: "done" };

const sol = (lamports: number | bigint) => {
  const v = Number(lamports) / LAMPORTS_PER_SOL;
  return Math.abs(v) > 0 && Math.abs(v) < 0.001 ? v.toFixed(6) : v.toFixed(4);
};
const usd = (n: number | null) =>
  n === null ? "—" : n < 0.01 ? (n === 0 ? "$0" : "<$0.01") : n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const short = (s: string) => (s.length > 28 ? `${s.slice(0, 27)}…` : s);
const shortMint = (m: string) => `${m.slice(0, 4)}…${m.slice(-4)}`;

function labelFor(mint: string, cg: CgHolding | undefined): string {
  const parts = [cg?.symbol, cg?.name].filter((x): x is string => !!x && x.trim() !== "");
  return parts.length ? short(parts.join(" · ")) : shortMint(mint);
}

async function getBalance(owner: string): Promise<number> {
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [owner, { commitment: "confirmed" }] }),
  });
  const body = (await res.json()) as { result?: { value: number } };
  return body.result?.value ?? 0;
}

function ProgressBar({ progress }: { progress: Progress }) {
  return (
    <div className="progress">
      <progress max={Math.max(progress.total, 1)} value={progress.done} />
      <p className="muted">
        {progress.label}
        {progress.total > 1 ? ` (${progress.done} of ${progress.total})` : ""}
      </p>
    </div>
  );
}

export default function App() {
  const [phase, setPhase] = useState<Phase>({ name: "connect" });
  const [error, setError] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  /** False when looking at a wallet by address: everything works except approving. */
  const [connected, setConnected] = useState(false);
  const [watchInput, setWatchInput] = useState("");
  const [prep, setPrep] = useState<Prepared | null>(null);
  const [dial, setDial] = useState<Dial>("definitely");
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [closeEmpties, setCloseEmpties] = useState(true);
  const [, setRouteTick] = useState(0);
  const [send, setSend] = useState<SendState | null>(null);
  const queue = useRef<RouteQueue | null>(null);
  /** The wallet the page is about right now; work started for an earlier one checks this and stops. */
  const ownerRef = useRef<string | null>(null);
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;

  const selected = useMemo(
    () => (prep ? prep.rows.filter((r) => selectedByDial(r.verdict, dial)) : []),
    [prep, dial],
  );
  const included = useMemo(() => selected.filter((r) => !removed.has(r.mint)), [selected, removed]);

  // Background sale routes for what's selected, most certain verdicts first, then by value.
  useEffect(() => {
    if (!queue.current) return;
    const order = [...included].sort(
      (a, b) => TIER_ORDER[a.verdict] - TIER_ORDER[b.verdict] || (b.valueUsd ?? -1) - (a.valueUsd ?? -1),
    );
    queue.current.want(order.map((r) => r.mint));
  }, [included]);

  /** Back to step 1 for a different wallet (or none): everything prepared for the last one is dropped. */
  function startOver(next: string | null, isConnected: boolean) {
    ownerRef.current = next;
    queue.current = null;
    setOwner(next);
    setConnected(isConnected);
    setPrep(null);
    setRemoved(new Set());
    setSend(null);
    setDial("definitely");
    setPhase({ name: "connect" });
  }

  async function connect() {
    setError(null);
    const p = phantom();
    if (!p) {
      setError("Phantom wasn't found in this browser. Install it, or open this page in Phantom's in-app browser.");
      return;
    }
    try {
      const { publicKey } = await p.connect();
      startOver(publicKey.toBase58(), true);
    } catch (e) {
      setError(`Phantom didn't connect: ${String((e as Error).message ?? e)}`);
    }
  }

  /** Disconnect, then connect again: Phantom connects whichever account is selected in it. */
  async function connectAnother() {
    const p = phantom();
    try {
      await p?.disconnect?.();
    } catch {
      /* already disconnected */
    }
    startOver(null, false);
    await connect();
  }

  // Switching account inside Phantom restarts the page for the new wallet, unless a cleanup is being sent.
  useEffect(() => {
    const p = phantom();
    if (!p?.on) return;
    const onChange = (key: { toBase58(): string } | null) => {
      if (!ownerRef.current || phaseRef.current.name === "sending") return;
      if (key) {
        if (key.toBase58() !== ownerRef.current) startOver(key.toBase58(), true);
        return;
      }
      // The new account hasn't approved this site yet: ask without a pop-up, else go back to Connect.
      p.connect({ onlyIfTrusted: true })
        .then(({ publicKey }) => startOver(publicKey.toBase58(), true))
        .catch(() => startOver(null, false));
    };
    p.on("accountChanged", onChange);
    return () => (p.off ?? p.removeListener)?.call(p, "accountChanged", onChange);
  }, []);

  function watch(event: FormEvent) {
    event.preventDefault();
    const a = watchInput.trim();
    if (!isPubkey(a)) {
      setError("That isn't a valid Solana address.");
      return;
    }
    setError(null);
    startOver(a, false);
  }

  async function prepare() {
    if (!owner) return;
    setError(null);
    const step = (label: string, done = 0, total = 1) => setPhase({ name: "preparing", progress: { label, done, total } });
    try {
      step("Reading your token accounts");
      const [accounts, holdings, balance] = await Promise.all([fetchTokenAccounts(owner), loadHoldings(owner), getBalance(owner)]);
      step("Asking CoinGecko about your tokens");
      const wallet = await fetchWallet(owner).catch(() => ({ holdings: [] as CgHolding[], solUsd: null }));
      const cg = new Map(wallet.holdings.map((h) => [h.address, h]));
      step("Checking each token's supply and mint authority");
      const mintInfo = await fetchMintInfo([...new Set(accounts.map((a) => a.mint))]);
      const supplies = new Map([...mintInfo].map(([m, i]) => [m, i.supply]));
      const known = new Set(
        wallet.holdings.filter((h) => h.name || h.symbol || h.coingeckoId || h.valueUsd !== null || h.reserveUsd !== null).map((h) => h.address),
      );
      const { fungible, nft, collectible } = splitByScope(accounts, supplies, wallet.holdings.length ? known : null);

      const base = (a: (typeof fungible)[number]): Row => ({
        mint: a.mint,
        label: labelFor(a.mint, cg.get(a.mint)),
        lamports: a.lamports,
        valueUsd: cg.get(a.mint)?.valueUsd ?? null,
        verdict: "not-classified",
        reasons: [],
      });
      const live = fungible.filter((a) => a.amountRaw !== "0" && !a.frozen && a.mint !== WRAPPED_SOL);
      const frozen = fungible.filter((a) => a.frozen).map(base);
      const empties = fungible.filter((a) => a.amountRaw === "0" && !a.frozen && a.mint !== WRAPPED_SOL).map(base);

      const authority = new Map([...mintInfo].map(([m, i]) => [m, i.mintAuthority]));
      const mints = [...new Set(live.map((a) => a.mint))];
      const signals = await fetchSignals(mints, authority, (done, total) => step("Running the autopsy on each token", done, total));
      const seen = new Set<string>();
      const rows: Row[] = [];
      for (const a of live) {
        if (seen.has(a.mint)) continue;
        seen.add(a.mint);
        const c = classify(signals.get(a.mint)!);
        rows.push({ ...base(a), verdict: c.verdict, reasons: c.reasons });
      }

      if (ownerRef.current !== owner) return; // the wallet changed while this was running
      const skip = new Set(rows.filter((r) => r.valueUsd !== null && r.valueUsd < SKIP_ROUTE_BELOW_USD).map((r) => r.mint));
      queue.current = new RouteQueue(owner, holdings, skip, () => setRouteTick((t) => t + 1));
      setRemoved(new Set());
      setPrep({
        owner,
        rows,
        empties,
        frozen,
        nftCount: nft.length,
        collectibleCount: collectible.length,
        holdings,
        balance,
        solUsd: wallet.solUsd,
      });
      setPhase({ name: "ready" });
    } catch (e) {
      if (ownerRef.current !== owner) return;
      setError(`Preparing failed: ${String((e as Error).message ?? e)}`);
      setPhase({ name: "connect" });
    }
  }

  async function makePlan() {
    if (!prep || !queue.current) return;
    setError(null);
    const step = (label: string, done = 0, total = 1) => setPhase({ name: "planning", progress: { label, done, total } });
    try {
      const sellMints = included.map((r) => r.mint);
      const routes = await queue.current.ensure(sellMints, undefined, (done, total) => step("Getting sale prices from Jupiter", done, total));
      step("Re-reading your token accounts");
      const holdings = await loadHoldings(prep.owner);
      const mints = [...sellMints, ...(closeEmpties ? prep.empties.map((r) => r.mint) : [])];
      const plan = await planCleanup(new PublicKey(prep.owner), holdings, routes, mints, MIN_SALE_LAMPORTS, (s) => step(s));
      if (ownerRef.current !== prep.owner) return; // the wallet changed while this was running
      setPhase({ name: "confirm", plan });
    } catch (e) {
      if (ownerRef.current !== prep.owner) return;
      setError(`Planning failed: ${String((e as Error).message ?? e)}`);
      setPhase({ name: "ready" });
    }
  }

  async function approve(state: SendState) {
    const p = phantom();
    if (!p || !prep) return;
    setError(null);
    const wallet = new PublicKey(prep.owner);
    const remaining = state.remaining;
    const batches: PlannedTx[][] = [];
    for (let i = 0; i < remaining.length; i += MAX_TXS_PER_APPROVAL) batches.push(remaining.slice(i, i + MAX_TXS_PER_APPROVAL));
    const sent = [...state.sent];
    const failed: SendState["failed"] = [];
    const done = new Set<PlannedTx>();
    const total = remaining.length;
    const show = (label: string) => setPhase({ name: "sending", progress: { label, done: done.size + failed.length, total } });
    let cancelled = false;
    for (let b = 0; b < batches.length && !cancelled; b++) {
      const of = batches.length > 1 ? ` (approval ${b + 1} of ${batches.length})` : "";
      show(`Final check of each transaction${of}`);
      const fb = await finalTransactions(wallet, batches[b]);
      for (const d of fb.dropped) failed.push({ tx: d.planned, error: d.why });
      if (!fb.ready.length) continue;
      show(`Approve ${fb.ready.length} transaction${fb.ready.length === 1 ? "" : "s"} in Phantom within about a minute${of}`);
      let signed;
      try {
        signed = await p.signAllTransactions(fb.ready.map((f) => f.tx));
      } catch (e) {
        const err = e as { code?: number; message?: string };
        setError(err.code === 4001 ? "Cancelled in Phantom. Nothing more was sent." : `Phantom: ${String(err.message ?? e)}`);
        cancelled = true;
        break;
      }
      for (let i = 0; i < signed.length; i++) {
        show(`Sending${of}`);
        const r = await sendSigned(signed[i]);
        if (r.signature) {
          sent.push({ tx: fb.ready[i].planned, signature: r.signature });
          done.add(fb.ready[i].planned);
        } else {
          failed.push({ tx: fb.ready[i].planned, error: r.error ?? "not sent" });
        }
        await sleep(250);
      }
    }
    setPhase({ name: "sending", progress: { label: "Confirming on-chain", done: total, total } });
    const fresh = sent.filter((s) => !state.statuses.has(s.signature));
    const statuses = new Map(state.statuses);
    const confirmed = await confirmAll(fresh.map((s) => s.signature));
    fresh.forEach((s, i) => statuses.set(s.signature, confirmed[i]?.status ?? "unknown"));
    const balanceAfter = await getBalance(prep.owner).catch(() => null);
    const failedTxs = new Set(failed.map((f) => f.tx));
    setSend({
      ...state,
      remaining: remaining.filter((t) => !done.has(t)),
      sent,
      failed: [...state.failed.filter((f) => !done.has(f.tx) && !failedTxs.has(f.tx)), ...failed],
      statuses,
      balanceAfter,
    });
    setPhase({ name: "done" });
  }

  async function startSending(plan: Plan) {
    if (!prep) return;
    const balanceBefore = await getBalance(prep.owner).catch(() => prep.balance);
    const state: SendState = {
      plan,
      remaining: plan.transactions.filter((t) => t.sim.ok),
      sent: [],
      failed: [],
      statuses: new Map(),
      balanceBefore,
      balanceAfter: null,
    };
    setSend(state);
    await approve(state);
  }

  const busy = phase.name === "preparing" || phase.name === "planning" || phase.name === "sending";

  return (
    <main>
      <header>
        <h1>pristine</h1>
        <p className="tag">Clean the dead tokens out of your Solana wallet and take back the SOL locked in them.</p>
      </header>

      {error && <p className="error">{error}</p>}

      <section>
        <h2>1. Connect</h2>
        {owner && (
          <p>
            {connected ? "Connected" : "Looking at"}: <code>{shortMint(owner)}</code>
            {!connected && <span className="muted"> (read-only: connect Phantom to clean up)</span>}
          </p>
        )}
        {connected && (
          <>
            <button onClick={connectAnother} disabled={busy}>
              Connect another wallet
            </button>
            <p className="small">
              Phantom connects the account selected in it, so switch accounts there first. Switching in Phantom while
              you're here also starts over with the new wallet.
            </p>
          </>
        )}
        {!connected && (
          <>
            <button className="primary" onClick={connect}>Connect Phantom</button>
            <form onSubmit={watch}>
              <input
                value={watchInput}
                onChange={(e) => setWatchInput(e.target.value)}
                placeholder="…or look at any wallet address, read-only"
                spellCheck={false}
              />
              <button type="submit">Look</button>
            </form>
          </>
        )}
      </section>

      {owner && (
        <section>
          <h2>2. Prepare your tokens</h2>
          {phase.name === "preparing" ? (
            <ProgressBar progress={phase.progress} />
          ) : (
            <button className={prep ? undefined : "primary"} onClick={prepare} disabled={busy}>
              {prep ? "Prepare again" : "Prepare tokens"}
            </button>
          )}
          {prep && phase.name !== "preparing" && (
            <p className="muted">
              {prep.rows.length} tokens checked, {prep.empties.length} empty accounts, {prep.frozen.length} frozen. Not
              touched: {prep.nftCount} NFTs and {prep.collectibleCount} collectibles. SOL balance {sol(prep.balance)}.
            </p>
          )}
        </section>
      )}

      {prep && phase.name !== "preparing" && (
        <ChooseAndReview
          prep={prep}
          dial={dial}
          setDial={setDial}
          selected={selected}
          removed={removed}
          setRemoved={setRemoved}
          closeEmpties={closeEmpties}
          setCloseEmpties={setCloseEmpties}
          queue={queue.current}
          disabled={busy || phase.name === "confirm" || phase.name === "done"}
          onPlan={makePlan}
          planning={phase.name === "planning" ? phase.progress : null}
          includedCount={included.length}
        />
      )}

      {phase.name === "confirm" && prep && (
        <Confirm
          plan={phase.plan}
          prep={prep}
          canApprove={connected}
          onBack={() => setPhase({ name: "ready" })}
          onApprove={() => startSending(phase.plan)}
        />
      )}

      {phase.name === "sending" && (
        <section>
          <h2>5. Cleaning up</h2>
          <ProgressBar progress={phase.progress} />
        </section>
      )}

      {phase.name === "done" && send && prep && (
        <Receipt
          send={send}
          prep={prep}
          onRetry={() => approve(send)}
          onAgain={() => {
            setSend(null);
            void prepare();
          }}
        />
      )}

      <footer className="muted">
        Data provided by CoinGecko · Sales routed by Jupiter · Nothing is signed without your approval in Phantom.
      </footer>
      <GuideLines />
      <SoundToggle />
    </main>
  );
}

function ChooseAndReview(props: {
  prep: Prepared;
  dial: Dial;
  setDial: (d: Dial) => void;
  selected: Row[];
  removed: Set<string>;
  setRemoved: (s: Set<string>) => void;
  closeEmpties: boolean;
  setCloseEmpties: (v: boolean) => void;
  queue: RouteQueue | null;
  disabled: boolean;
  onPlan: () => void;
  planning: Progress | null;
  includedCount: number;
}) {
  const { prep, dial, selected, removed } = props;
  const counts = (d: Dial) => prep.rows.filter((r) => selectedByDial(r.verdict, d)).length;
  const countBy = useMemo(
    () => ({ definitely: counts("definitely"), probably: counts("probably"), maybe: counts("maybe") }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [prep.rows],
  );
  const rays = useMemo(
    () =>
      prep.rows
        .filter((r) => selectedByDial(r.verdict, "maybe"))
        .sort((a, b) => TIER_ORDER[a.verdict] - TIER_ORDER[b.verdict] || (b.valueUsd ?? -1) - (a.valueUsd ?? -1)),
    [prep.rows],
  );
  const DialView = DIAL_STYLE === "bursts" ? BurstDial : FanDial;
  const notSelected = prep.rows
    .filter((r) => !selectedByDial(r.verdict, dial))
    .sort((a, b) => TIER_ORDER[a.verdict] - TIER_ORDER[b.verdict] || (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const deposits =
    selected.filter((r) => !removed.has(r.mint)).reduce((s, r) => s + r.lamports, 0) +
    (props.closeEmpties ? prep.empties.reduce((s, r) => s + r.lamports, 0) : 0);
  const toggle = (mint: string) => {
    const next = new Set(removed);
    if (next.has(mint)) next.delete(mint);
    else next.add(mint);
    props.setRemoved(next);
  };

  return (
    <>
      <section>
        <h2>3. Choose what to clear</h2>
        <div className="options">
          <div className="option disabled">
            <strong>Liquidate wallet</strong>
            <span className="muted">Sell or burn every token.</span>
            <ComingSoon />
          </div>
          <div className="option disabled">
            <strong>Dump memecoins</strong>
            <span className="muted">Sell or burn every memecoin, using CoinGecko's categories.</span>
            <ComingSoon />
          </div>
          <div className="option chosen">
            <strong>Rug removal</strong>
            <span className="muted">Only tokens the autopsy finds dead, judged on CoinGecko data.</span>
          </div>
        </div>

        <h3 className="dial-q">How sure should we be?</h3>
        <DialView
          rays={rays}
          dial={dial}
          setDial={props.setDial}
          counts={countBy}
          removed={removed}
          disabled={props.disabled}
        />
        <p className="muted">
          {dial === "definitely"
            ? "Only tokens with no real trading left. Tested with no false positives on our labelled wallet."
            : "Looser: also takes tokens that still trade a little but are unlikely to recover. More likely to include something you'd keep, so check the review."}
        </p>
        <p>
          <strong>{props.includedCount}</strong> tokens selected
          {props.closeEmpties && prep.empties.length ? <> and {prep.empties.length} empty accounts</> : null}. Deposits to
          reclaim: <strong>{sol(deposits)} SOL</strong>, plus whatever the tokens sell for.
        </p>
      </section>

      <section>
        <h2>4. Review</h2>
        <details>
          <summary>
            Check the {selected.length} selected tokens and untick any you want to keep
          </summary>
          {selected.length === 0 ? (
            <p className="muted">Nothing at this setting. Try a looser position on the dial.</p>
          ) : (
            <table className="review">
              <thead>
                <tr>
                  <th>Clear</th>
                  <th>Token</th>
                  <th>Verdict and evidence</th>
                  <th>CoinGecko value</th>
                  <th>Sells for</th>
                </tr>
              </thead>
              <tbody>
                {selected.map((r) => (
                  <tr key={r.mint} className={removed.has(r.mint) ? "kept" : ""}>
                    <td>
                      <input
                        type="checkbox"
                        checked={!removed.has(r.mint)}
                        onChange={() => toggle(r.mint)}
                        disabled={props.disabled}
                        aria-label={`Clear ${r.label}`}
                      />
                    </td>
                    <td>
                      {r.label}
                      <div className="muted small">{shortMint(r.mint)}</div>
                    </td>
                    <td>
                      <span className={`badge ${r.verdict}`}>{VERDICT_LABEL[r.verdict]}</span>
                      <ul className="evidence">
                        {r.reasons.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    </td>
                    <td>{usd(r.valueUsd)}</td>
                    <td>
                      <SaleCell row={r} queue={props.queue} solUsd={prep.solUsd} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {prep.empties.length > 0 && (
            <label className="empties">
              <input
                type="checkbox"
                checked={props.closeEmpties}
                onChange={(e) => props.setCloseEmpties(e.target.checked)}
                disabled={props.disabled}
              />
              Also close {prep.empties.length} empty token accounts ({sol(prep.empties.reduce((s, r) => s + r.lamports, 0))}{" "}
              SOL in deposits, nothing in them to lose)
            </label>
          )}
          <p className="muted small">Data provided by CoinGecko. Sale prices are live Jupiter quotes and refresh before you confirm.</p>
        </details>

        <details>
          <summary>
            Not selected at this setting ({notSelected.length + prep.frozen.length}): why
          </summary>
          <table className="review">
            <thead>
              <tr>
                <th>Token</th>
                <th>Verdict</th>
                <th>Why it isn't selected</th>
              </tr>
            </thead>
            <tbody>
              {notSelected.map((r) => (
                <tr key={r.mint}>
                  <td>
                    {r.label}
                    <div className="muted small">{shortMint(r.mint)}</div>
                  </td>
                  <td>
                    <span className={`badge ${r.verdict}`}>{VERDICT_LABEL[r.verdict]}</span>
                  </td>
                  <td>
                    <ul className="evidence">
                      {(r.verdict === "not-classified" ? r.reasons : [`Only selected further along the dial`, ...r.reasons]).map(
                        (x) => (
                          <li key={x}>{x}</li>
                        ),
                      )}
                    </ul>
                  </td>
                </tr>
              ))}
              {prep.frozen.map((r) => (
                <tr key={`f${r.mint}`}>
                  <td>
                    {r.label}
                    <div className="muted small">{shortMint(r.mint)}</div>
                  </td>
                  <td>Frozen</td>
                  <td className="muted">Frozen by its issuer, so it can't be sold, burned or closed.</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">Data provided by CoinGecko.</p>
        </details>

        {props.planning ? (
          <ProgressBar progress={props.planning} />
        ) : (
          <button className="primary" onClick={props.onPlan} disabled={props.disabled || (props.includedCount === 0 && !(props.closeEmpties && prep.empties.length))}>
            Prepare transactions
          </button>
        )}
      </section>
    </>
  );
}

const PRISM_COLOURS = ["#82daff", "#f9e471", "#efbc6b", "#f8ac9e", "#86d59c", "#fbb6ec", "#cebeef"];

/** "COMING SOON" stamped over an option, each letter in the next prism colour. */
function ComingSoon() {
  let k = 0;
  return (
    <span className="soon">
      <span className="sr-only">Coming soon</span>
      <span aria-hidden="true">
        {Array.from("COMING SOON", (ch, i) =>
          ch === " " ? (
            <span key={i}> </span>
          ) : (
            <span key={i} style={{ color: PRISM_COLOURS[k++ % PRISM_COLOURS.length] }}>
              {ch}
            </span>
          ),
        )}
      </span>
    </span>
  );
}

/** A flagged gap between CoinGecko's value and Jupiter's quote, with a note on hover or focus saying why. */
function PriceGap({ text, noBuyer }: { text: string; noBuyer: boolean }) {
  const id = useId();
  return (
    <span className="tip">
      <span className="flag small" tabIndex={0} aria-describedby={id}>
        {text}
      </span>
      <span role="tooltip" id={id} className="tip-box">
        CoinGecko values a token at the price it last traded at in its pools, however long ago that was. It doesn't
        say whether anyone would buy at that price now.{" "}
        {noBuyer
          ? "Jupiter looks for real buyers: no pool will take these tokens for more than a fraction of a cent, so they can't be sold and are burned to free the deposit instead."
          : "Jupiter's quote is what the pools will actually pay for your tokens right now. When a pool has little left in it, selling into it moves the price, so you get far less."}
      </span>
    </span>
  );
}

function SaleCell({ row, queue, solUsd }: { row: Row; queue: RouteQueue | null; solUsd: number | null }) {
  const entry = queue?.get(row.mint);
  if (!entry) return <span className="muted">checking…</span>;
  const r = entry.result;
  if (!r.ok || r.build.outLamports < MIN_SALE_LAMPORTS) {
    const listed = row.valueUsd !== null && row.valueUsd >= 0.01;
    return (
      <span>
        No buyer: burned
        {listed && <PriceGap text={`CoinGecko lists ${usd(row.valueUsd)}`} noBuyer />}
      </span>
    );
  }
  const saleUsd = solUsd !== null ? (Number(r.build.outLamports) / LAMPORTS_PER_SOL) * solUsd : null;
  const gap = row.valueUsd !== null && saleUsd !== null && row.valueUsd >= 0.01 && saleUsd < 0.25 * row.valueUsd;
  return (
    <span>
      {sol(r.build.outLamports)} SOL
      {saleUsd !== null && <div className="muted small">{usd(saleUsd)}</div>}
      {gap && <PriceGap text={`far below CoinGecko's ${usd(row.valueUsd)}`} noBuyer={false} />}
    </span>
  );
}

function Confirm({
  plan,
  prep,
  canApprove,
  onBack,
  onApprove,
}: {
  plan: Plan;
  prep: Prepared;
  canApprove: boolean;
  onBack: () => void;
  onApprove: () => void;
}) {
  const ok = plan.transactions.filter((t) => t.sim.ok);
  const approvals = Math.ceil(ok.length / MAX_TXS_PER_APPROVAL);
  const fees = BigInt(ok.length) * 5_000n + ok.reduce((s, t) => s + BigInt(Math.ceil(((t.sim.unitsConsumed ?? 0) * 1.2 + 10_000) * 25_000 / 1e6)), 0n);
  const net = plan.expectedLamports + plan.depositLamports - fees;
  const hasSales = plan.sells.length > 0;
  const lowSol = hasSales && prep.balance < 3_000_000;
  const failedSim = plan.transactions.length - ok.length;
  const name = (m: string) => prep.rows.find((r) => r.mint === m)?.label ?? shortMint(m);
  const seconds = approvals * 25 + ok.length;
  return (
    <section>
      <h2>Confirm</h2>
      <ul>
        <li>
          Sell {plan.sells.length}, burn {plan.burns.length}, close {plan.closes.length} empty accounts.
        </li>
        <li>
          {ok.length} transaction{ok.length === 1 ? "" : "s"}, <strong>{approvals} approval{approvals === 1 ? "" : "s"}</strong> in
          Phantom. Each approval has to be finished within about a minute.
        </li>
        <li>About {seconds < 90 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`} from your first approval to done.</li>
        <li>
          Expected back: about <strong>{sol(net)} SOL</strong> ({sol(plan.depositLamports)} in deposits
          {hasSales ? `, ${sol(plan.expectedLamports)} from sales` : ""}, minus {sol(fees)} in network fees).
          {hasSales ? " Sales can come in up to 3% lower." : ""}
        </li>
      </ul>
      {plan.burns.length > 0 && (
        <p className="warn">
          Burned tokens are destroyed for good. They had no buyer worth selling to; only their deposits come back.
        </p>
      )}
      {lowSol && (
        <p className="warn">
          Your wallet has {sol(prep.balance)} SOL. Each sale briefly needs about 0.002 SOL; transactions without a sale go first and free up
          deposits.
        </p>
      )}
      {(plan.skipped.length > 0 || plan.converted.length > 0 || plan.tooBig.length > 0 || failedSim > 0) && (
        <details>
          <summary>Changes from your selection</summary>
          <ul className="small">
            {plan.converted.map((c) => (
              <li key={`c${c.mint}`}>
                {name(c.mint)}: {c.why}.
              </li>
            ))}
            {plan.skipped.map((c) => (
              <li key={`s${c.mint}`}>
                {name(c.mint)}: left alone, {c.why}.
              </li>
            ))}
            {plan.tooBig.map((m) => (
              <li key={`t${m}`}>{name(m)}: left alone, too large to fit in a transaction.</li>
            ))}
            {failedSim > 0 && <li>{failedSim} transaction(s) failed their final simulation and will not be sent.</li>}
          </ul>
        </details>
      )}
      <div className="actions">
        <button onClick={onBack}>Back</button>
        <button className="primary" onClick={onApprove} disabled={ok.length === 0 || !canApprove}>
          Approve in Phantom
        </button>
        {!canApprove && <span className="muted small">Read-only: connect Phantom as this wallet to clean up.</span>}
      </div>
    </section>
  );
}

function Receipt({ send, prep, onRetry, onAgain }: { send: SendState; prep: Prepared; onRetry: () => void; onAgain: () => void }) {
  const name = (m: string) => prep.rows.find((r) => r.mint === m)?.label ?? prep.empties.find((r) => r.mint === m)?.label ?? shortMint(m);
  const landed = send.sent.filter((s) => ["confirmed", "finalized"].includes(send.statuses.get(s.signature) ?? ""));
  const change = send.balanceAfter !== null ? send.balanceAfter - send.balanceBefore : null;
  const verb = { sell: "Sold", burn: "Burned", close: "Closed (empty)" } as const;
  return (
    <section>
      <h2>Done</h2>
      <p>
        {landed.length} of {send.sent.length} transactions confirmed
        {change !== null && (
          <>
            . Your SOL balance changed by <strong>{change >= 0 ? "+" : ""}{sol(change)} SOL</strong>
          </>
        )}
        .
      </p>
      {send.remaining.length > 0 && (
        <p className="warn">
          {send.remaining.length} transaction{send.remaining.length === 1 ? " wasn't" : "s weren't"} sent.{" "}
          <button onClick={onRetry}>Retry them</button>
        </p>
      )}
      <details open>
        <summary>Receipt</summary>
        <table className="review">
          <thead>
            <tr>
              <th>Token</th>
              <th>What happened</th>
              <th>Transaction</th>
            </tr>
          </thead>
          <tbody>
            {send.sent.flatMap((s) =>
              s.tx.items.map((i) => (
                <tr key={`${s.signature}${i.mint.toBase58()}`}>
                  <td>{name(i.mint.toBase58())}</td>
                  <td>
                    {verb[i.kind]}
                    {i.kind === "sell" ? ` for ~${sol(i.build.outLamports)} SOL` : ""}
                  </td>
                  <td>
                    <a href={`https://solscan.io/tx/${s.signature}`} target="_blank" rel="noopener noreferrer">
                      {send.statuses.get(s.signature) ?? "sent"}
                    </a>
                  </td>
                </tr>
              )),
            )}
            {send.failed.flatMap((f) =>
              f.tx.items.map((i) => (
                <tr key={`f${i.mint.toBase58()}`} className="kept">
                  <td>{name(i.mint.toBase58())}</td>
                  <td colSpan={2}>Not done: {f.error}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </details>
      <button onClick={onAgain}>Prepare again</button>
    </section>
  );
}
