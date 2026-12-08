// Plan a wallet cleanup: decide sell or burn per token, pack into as few
// transactions as fit, probe for sale leftovers, simulate, and produce final
// unsigned transactions. Nothing here signs or sends.
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { MAX_LOADED_ACCOUNTS_DATA_BYTES, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "./instructions";
import { fetchSellBuild, type BuildResult } from "./jupiter";
import { mapLimit, sleep } from "../util";
import { compile, pack, WALLET_SAFE_TX_BYTES, type Item, type Packed, type SellItem } from "./pack";
import { latestBlockhash, latestBlockhashInfo, simulate, type BlockhashInfo, type SimulationResult } from "./simulate";

export interface Holding {
  mint: string;
  account: PublicKey;
  program: PublicKey;
  amountRaw: string;
  lamports: number;
  frozen: boolean;
  /** Token-2022 transfer fees withheld in this account (0 otherwise); they block closing. */
  withheld: bigint;
}


export async function loadHoldings(owner: string): Promise<Map<string, Holding>> {
  const call = (id: number, programId: string) => ({
    jsonrpc: "2.0",
    id,
    method: "getTokenAccountsByOwner",
    params: [owner, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }],
  });
  const res = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([call(1, TOKEN_PROGRAM.toBase58()), call(2, TOKEN_2022_PROGRAM.toBase58())]),
  });
  const body = (await res.json()) as Array<{
    id: number;
    result?: {
      value: Array<{
        pubkey: string;
        account: {
          lamports: number;
          data: {
            parsed: {
              info: {
                mint: string;
                state: string;
                tokenAmount: { amount: string };
                extensions?: Array<{ extension: string; state?: { withheldAmount?: number | string } }>;
              };
            };
          };
        };
      }>;
    };
    error?: { message: string };
  }>;
  const out = new Map<string, Holding>();
  for (const r of body) {
    if (r.error) throw new Error(r.error.message);
    for (const a of r.result?.value ?? []) {
      const info = a.account.data.parsed.info;
      // Two accounts for one mint: keep the one holding more (an old empty one must not hide a funded one).
      const prev = out.get(info.mint);
      if (prev && BigInt(prev.amountRaw) >= BigInt(info.tokenAmount.amount)) continue;
      out.set(info.mint, {
        mint: info.mint,
        account: new PublicKey(a.pubkey),
        program: r.id === 1 ? TOKEN_PROGRAM : TOKEN_2022_PROGRAM,
        amountRaw: info.tokenAmount.amount,
        lamports: a.account.lamports,
        frozen: info.state === "frozen",
        withheld: BigInt(info.extensions?.find((e) => e.extension === "transferFeeAmount")?.state?.withheldAmount ?? 0),
      });
    }
  }
  return out;
}

/**
 * Below this CoinGecko value a sale can't reach the minimum worth making
 * (20,000 lamports), so the token is burned without asking Jupiter. 7 Dec:
 * the cheapest token that sold was worth $0.0014; ten burned ones were under
 * $0.0005. Unknown value (no CoinGecko data) still gets a route request.
 */
export const SKIP_ROUTE_BELOW_USD = 0.0005;

const WRAPPED_SOL = "So11111111111111111111111111111111111111112";


// One gate for every route request in the page, so separate callers (the
// background prefetch and Prepare) share Jupiter's limit instead of racing.
const gate = { lastStart: 0, limitedUntil: 0, pausedUntil: 0 };
async function routeGate() {
  const now = Date.now();
  const limited = now < gate.limitedUntil;
  const at = Math.max(now, gate.pausedUntil, limited ? gate.lastStart + 1_050 : 0);
  gate.lastStart = at;
  if (at > now) await sleep(at - now);
}

/**
 * One Jupiter sale route. Jupiter's free tier allows 60 requests a minute per
 * organisation: requests go out freely until a 429, then everything pauses
 * and continues at one per ~1.05 s for a minute.
 */
export async function fetchRoute(
  owner: string,
  h: Holding | undefined,
  mint: string,
  skip: ReadonlySet<string> = new Set(),
): Promise<BuildResult> {
  if (!h || h.amountRaw === "0") return { ok: false, status: 0, error: "nothing to sell" };
  if (skip.has(mint)) return { ok: false, status: 0, error: "worth too little to sell (CoinGecko value)" };
  for (let tries = 0; ; tries++) {
    await routeGate();
    const result = await fetchSellBuild(mint, owner, h.amountRaw, 40);
    if (result.ok || result.status !== 429 || tries >= 5) return result;
    gate.limitedUntil = Date.now() + 60_000;
    gate.pausedUntil = Math.max(gate.pausedUntil, Date.now() + 2_000 * (tries + 1));
  }
}

export interface PlannedTx {
  items: Item[];
  bytes: number;
  accounts: number;
  sim: SimulationResult;
}

export interface Plan {
  transactions: PlannedTx[];
  sells: string[];
  burns: string[];
  /** Empty accounts, closed for their deposit. */
  closes: string[];
  /** Sales whose route failed simulation and that are burned instead. */
  converted: Array<{ mint: string; why: string }>;
  leftovers: Array<{ mint: string; remainder: string }>;
  skipped: Array<{ mint: string; why: string }>;
  tooBig: string[];
  expectedLamports: bigint;
  depositLamports: bigint;
}

/**
 * Sell a token when a route exists and it returns at least `minSaleLamports`;
 * otherwise burn it. Frozen accounts are skipped (they can't be burned or closed).
 */
export async function planCleanup(
  owner: PublicKey,
  holdings: Map<string, Holding>,
  routes: Map<string, BuildResult>,
  mints: string[],
  minSaleLamports = 20_000n,
  onStage: (stage: string) => void = () => {},
  maxBytes = WALLET_SAFE_TX_BYTES,
): Promise<Plan> {
  const items: Item[] = [];
  const converted: Plan["converted"] = [];
  const skipped: Plan["skipped"] = [];
  for (const mint of mints) {
    const h = holdings.get(mint);
    if (!h) {
      skipped.push({ mint, why: "not in wallet" });
      continue;
    }
    if (h.frozen) {
      skipped.push({ mint, why: "frozen by its issuer" });
      continue;
    }
    if (mint === WRAPPED_SOL) {
      skipped.push({ mint, why: "wrapped SOL: unwrap it in your wallet instead" });
      continue;
    }
    const base = { label: mint, mint: new PublicKey(mint), account: h.account, program: h.program, harvest: h.withheld > 0n };
    if (h.amountRaw === "0") {
      items.push({ kind: "close", ...base });
      continue;
    }
    const r = routes.get(mint);
    if (r?.ok && r.build.outLamports >= minSaleLamports) items.push({ kind: "sell", ...base, build: r.build });
    else items.push({ kind: "burn", ...base, amount: BigInt(h.amountRaw) });
  }

  onStage("Checking what each sale leaves behind");
  const blockhash = await latestBlockhash();
  // A sale whose transaction can't leave the wallet room for its safety checks is burned instead.
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== "sell") continue;
    const alone = compile([it], owner, blockhash);
    if (alone && alone.bytes <= maxBytes) continue;
    if (tooValuableToBurn(it)) {
      skipped.push({ mint: it.mint.toBase58(), why: keptReason(it, "its sale doesn't fit in one transaction") });
      items[i] = null as unknown as Item; // removed below
      continue;
    }
    items[i] = asBurn(it, holdings);
    converted.push({ mint: it.mint.toBase58(), why: TOO_BIG });
  }
  for (let i = items.length - 1; i >= 0; i--) if (!items[i]) items.splice(i, 1);
  const leftovers: Plan["leftovers"] = [];
  await mapLimit(pack(items, owner, blockhash, maxBytes).packed, SIM_CONCURRENCY, async (p) => {
    const sells = p.items.filter((i): i is SellItem => i.kind === "sell");
    if (!sells.length) return;
    const open = compile(p.items, owner, blockhash, { closeSold: false });
    if (!open) return;
    const sim = await simulate(open.message, sells.map((s) => s.account.toBase58()));
    if (!sim.ok) return; // the final simulation will report it
    for (const s of sells) {
      const left = BigInt(sim.after[s.account.toBase58()] ?? "0");
      if (left > 0n) {
        s.remainder = left;
        leftovers.push({ mint: s.mint.toBase58(), remainder: left.toString() });
      }
    }
  });

  onStage("Packing and simulating");
  const { packed, tooBig } = packOrBurn(items, owner, blockhash, maxBytes, holdings, converted);
  let transactions: PlannedTx[] = await simulateAll(packed);

  // One bad token fails its whole transaction. Test each token from a failed
  // transaction on its own, turn failed sales into burns, and repack the rest.
  const failed = transactions.filter((t) => !t.sim.ok);
  if (failed.length) {
    onStage("Isolating tokens that failed simulation");
    const salvage: Item[] = [];
    for (const t of failed) {
      for (const item of t.items) {
        const res = await checkAlone(item, owner, blockhash, holdings);
        if (res.item) salvage.push(res.item);
        else skipped.push({ mint: item.mint.toBase58(), why: res.why });
        if (res.item && res.item.kind !== item.kind) converted.push({ mint: item.mint.toBase58(), why: res.why });
      }
    }
    const repacked = packOrBurn(salvage, owner, blockhash, maxBytes, holdings, converted);
    tooBig.push(...repacked.tooBig);
    transactions = [...transactions.filter((t) => t.sim.ok), ...(await simulateAll(repacked.packed))];
  }

  // Transactions without a sale go first: they need no temporary wrapped-SOL account
  // and return deposits straight away, which helps wallets that hold almost no SOL.
  const hasSale = (t: PlannedTx) => t.items.some((i) => i.kind === "sell");
  transactions.sort((a, b) => Number(hasSale(a)) - Number(hasSale(b)));

  const planned = transactions.flatMap((t) => t.items);
  const ready = transactions.filter((t) => t.sim.ok).flatMap((t) => t.items);
  const sells = planned.filter((i): i is SellItem => i.kind === "sell");
  return {
    transactions,
    sells: sells.map((s) => s.mint.toBase58()),
    burns: planned.filter((i) => i.kind === "burn").map((i) => i.mint.toBase58()),
    closes: planned.filter((i) => i.kind === "close").map((i) => i.mint.toBase58()),
    converted,
    leftovers,
    skipped,
    tooBig: tooBig.map((i) => i.mint.toBase58()),
    expectedLamports: ready.reduce((s, i) => s + (i.kind === "sell" ? i.build.outLamports : 0n), 0n),
    depositLamports: ready.reduce((s, i) => s + BigInt(holdings.get(i.mint.toBase58())?.lamports ?? 0), 0n),
  };
}

/** Simulations in flight at once: quicker, while staying under our RPC proxy's per-minute limit. */
const SIM_CONCURRENCY = 3;

const simulateAll = (packed: Packed[]): Promise<PlannedTx[]> =>
  mapLimit(packed, SIM_CONCURRENCY, async (p) => ({ items: p.items, bytes: p.bytes, accounts: p.accounts, sim: await simulate(p.message) }));

const TOO_BIG = "its sale doesn't fit in a transaction with room for the wallet's safety checks, so it is burned instead";

/**
 * A sale that can't go through is only turned into a burn when the sale was
 * worth less than this; anything worth more is kept and reported, never destroyed.
 */
export const BURN_GUARD_LAMPORTS = 1_000_000n; // 0.001 SOL

const tooValuableToBurn = (item: Item) => item.kind === "sell" && item.build.outLamports >= BURN_GUARD_LAMPORTS;
const keptReason = (item: Item, cause: string) =>
  `${cause}; kept rather than burned because it would sell for about ${
    item.kind === "sell" ? (Number(item.build.outLamports) / 1e9).toFixed(4) : "?"
  } SOL`;

function asBurn(item: Item, holdings: Map<string, Holding>): Item {
  if (item.kind !== "sell") return item;
  return {
    kind: "burn",
    label: item.label,
    mint: item.mint,
    account: item.account,
    program: item.program,
    amount: BigInt(holdings.get(item.mint.toBase58())?.amountRaw ?? "0"),
    harvest: item.harvest,
  };
}

/** Pack under `maxBytes`; sales that only fit alone over the cap (e.g. with a leftover burn) become burns. */
function packOrBurn(
  items: Item[],
  owner: PublicKey,
  blockhash: string,
  maxBytes: number,
  holdings: Map<string, Holding>,
  converted: Plan["converted"],
): { packed: Packed[]; tooBig: Item[] } {
  const first = pack(items, owner, blockhash, maxBytes);
  const retry = first.tooBig.filter((i) => i.kind === "sell" && !tooValuableToBurn(i));
  if (!retry.length) return first;
  for (const i of retry) converted.push({ mint: i.mint.toBase58(), why: TOO_BIG });
  const second = pack(retry.map((i) => asBurn(i, holdings)), owner, blockhash, maxBytes);
  return {
    packed: [...first.packed, ...second.packed],
    tooBig: [...first.tooBig.filter((i) => !retry.includes(i)), ...second.tooBig],
  };
}

/**
 * Simulate one token's cleanup on its own. A sale is probed for leftovers
 * first; if it still fails, the token is burned instead when that works.
 */
async function checkAlone(
  item: Item,
  owner: PublicKey,
  blockhash: string,
  holdings: Map<string, Holding>,
): Promise<{ item?: Item; why: string }> {
  const passes = async (it: Item) => {
    const p = compile([it], owner, blockhash);
    return !!p && (await simulate(p.message)).ok;
  };
  if (item.kind !== "sell") return (await passes(item)) ? { item, why: "" } : { why: "fails in simulation, even on its own" };

  const open = compile([item], owner, blockhash, { closeSold: false });
  if (open) {
    const acct = item.account.toBase58();
    const probe = await simulate(open.message, [acct]);
    if (probe.ok) {
      const left = BigInt(probe.after[acct] ?? "0");
      item.remainder = left > 0n ? left : undefined;
      if (await passes(item)) return { item, why: "" };
    }
  }
  if (!holdings.has(item.mint.toBase58())) return { why: "not in wallet" };
  if (tooValuableToBurn(item)) return { why: keptReason(item, "its sale fails in simulation") };
  const burn = asBurn(item, holdings);
  return (await passes(burn))
    ? { item: burn, why: "its sale route fails in simulation, so it is burned instead" }
    : { why: "fails in simulation, both sold and burned" };
}

/**
 * Phantom simulates a batch of up to 20 transactions cleanly; at 25 and above
 * it shows "Failed to simulate" and only offers an unsafe confirm (tested 7 Dec 2026).
 */
export const MAX_TXS_PER_APPROVAL = 20;

export interface FinalTx {
  tx: VersionedTransaction;
  packed: Packed;
  planned: PlannedTx;
  computeUnits: number;
  loadedBytesLimit: number;
  sim: SimulationResult;
}

export interface FinalBatch {
  ready: FinalTx[];
  /** Transactions that failed the last simulation and are left out. */
  dropped: Array<{ planned: PlannedTx; sim: SimulationResult | null; why: string }>;
  blockhash: BlockhashInfo;
}

/** Loaded-data limit from simulation, with room for anything a wallet adds. */
const loadedLimit = (measured: number | null) =>
  measured === null
    ? MAX_LOADED_ACCOUNTS_DATA_BYTES
    : Math.min(MAX_LOADED_ACCOUNTS_DATA_BYTES, Math.ceil(measured * 1.25) + 1024 * 1024);

/**
 * Recompile simulated transactions with a compute limit and a loaded-data
 * limit sized from simulation, simulate each final transaction again and
 * leave out any that would fail (Phantom's guidance for its "could be
 * malicious" warning). The blockhash is fetched last, after all simulation,
 * so its whole lifetime (about a minute) is left for the wallet approval.
 * Simulation replaces the blockhash anyway, so it can't go stale here.
 */
export async function finalTransactions(
  owner: PublicKey,
  transactions: PlannedTx[],
  microLamports = 25_000n,
): Promise<FinalBatch> {
  const simHash = await latestBlockhash();
  const checked: Array<{ planned: PlannedTx; computeUnits: number; loadedBytesLimit: number; sim: SimulationResult }> = [];
  const dropped: FinalBatch["dropped"] = [];
  const results = await mapLimit(
    transactions.filter((t) => t.sim.ok),
    SIM_CONCURRENCY,
    async (planned) => {
      const computeUnits = Math.min(1_400_000, Math.ceil((planned.sim.unitsConsumed ?? 200_000) * 1.2) + 10_000);
      const loadedBytesLimit = loadedLimit(planned.sim.loadedBytes);
      const draft = compile(planned.items, owner, simHash, { computeUnits, microLamports, loadedBytes: loadedBytesLimit });
      if (!draft) return { kind: "drop" as const, planned, sim: null, why: "no longer fits in one transaction" };
      const sim = await simulate(draft.message);
      if (!sim.ok) return { kind: "drop" as const, planned, sim, why: "failed the final simulation" };
      return { kind: "ok" as const, planned, computeUnits, loadedBytesLimit, sim };
    },
  );
  for (const r of results) {
    if (r.kind === "drop") dropped.push({ planned: r.planned, sim: r.sim, why: r.why });
    else checked.push({ planned: r.planned, computeUnits: r.computeUnits, loadedBytesLimit: r.loadedBytesLimit, sim: r.sim });
  }
  const blockhash = await latestBlockhashInfo();
  const ready: FinalTx[] = [];
  for (const c of checked) {
    const packed = compile(c.planned.items, owner, blockhash.blockhash, {
      computeUnits: c.computeUnits,
      microLamports,
      loadedBytes: c.loadedBytesLimit,
    });
    if (!packed) {
      dropped.push({ planned: c.planned, sim: c.sim, why: "no longer fits in one transaction" });
      continue;
    }
    ready.push({ tx: new VersionedTransaction(packed.message), packed, ...c });
  }
  return { ready, dropped, blockhash };
}
