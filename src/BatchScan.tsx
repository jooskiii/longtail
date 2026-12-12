// /scan: the quick scan for several wallets at once. One row per wallet and a
// total: their memecoins and their tokens with no market left, before cleaning them one after another.
// Read-only; each wallet is the same scan as /scan/<wallet>.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { isPubkey } from "../worker/validate";
import { GuideLines, SoundToggle } from "./GuideLines";
import { ScanFan } from "./ScanPage";
import { depositsSol, shortWallet, solText, usdText } from "./scanText";
import type { ScanResult } from "./scanTypes";
import { sleep } from "./util";

/** Fresh scans are rationed per visitor (ten a minute), so a batch stays within one minute's worth. */
export const MAX_WALLETS = 10;

interface Line {
  wallet: string;
  state: "waiting" | "scanning" | "limited" | "done" | "error";
  scan?: ScanResult;
  error?: string;
}

/** Addresses from pasted text: split on spaces, commas and new lines, duplicates dropped. */
export function parseWallets(text: string): { ok: string[]; bad: string[] } {
  const parts = [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
  return { ok: parts.filter((p) => isPubkey(p)), bad: parts.filter((p) => !isPubkey(p)) };
}

async function scanOne(wallet: string, onLimited: () => void): Promise<ScanResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`/api/wallet/${wallet}/scan`);
    if (r.status === 429) {
      onLimited();
      await sleep(Number(r.headers.get("retry-after") ?? "60") * 1000);
      continue;
    }
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new Error((body as { error?: string } | null)?.error ?? `The scan failed (${r.status}).`);
    return body as ScanResult;
  }
  throw new Error("Still too many scans; try again in a minute.");
}

export default function BatchScan() {
  const [input, setInput] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const run = useRef(0);

  async function start(wallets: string[]) {
    const id = ++run.current;
    setRunning(true);
    setLines(wallets.map((wallet) => ({ wallet, state: "waiting" })));
    history.replaceState(null, "", `/scan?wallets=${wallets.join(",")}`);
    const update = (wallet: string, patch: Partial<Line>) =>
      setLines((ls) => ls.map((l) => (l.wallet === wallet ? { ...l, ...patch } : l)));
    for (const wallet of wallets) {
      if (run.current !== id) return;
      update(wallet, { state: "scanning" });
      try {
        const scan = await scanOne(wallet, () => update(wallet, { state: "limited" }));
        update(wallet, { state: "done", scan });
      } catch (e) {
        update(wallet, { state: "error", error: (e as Error).message });
      }
    }
    if (run.current === id) setRunning(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const { ok, bad } = parseWallets(input);
    if (bad.length) return setError(`Not a Solana address: ${bad.slice(0, 3).map((b) => (b.length > 20 ? `${b.slice(0, 20)}…` : b)).join(", ")}`);
    if (!ok.length) return setError("Paste at least one wallet address.");
    if (ok.length > MAX_WALLETS) return setError(`Up to ${MAX_WALLETS} wallets at a time.`);
    setError(null);
    void start(ok);
  }

  // A shared link (/scan?wallets=a,b,c) scans straight away.
  useEffect(() => {
    document.title = "Scan several wallets · pristine";
    const { ok } = parseWallets(new URLSearchParams(location.search).get("wallets") ?? "");
    if (!ok.length) return;
    const list = ok.slice(0, MAX_WALLETS);
    setInput(list.join("\n"));
    void start(list);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const done = lines.filter((l) => l.scan).map((l) => l.scan!);
  const total = {
    tokens: done.reduce((n, s) => n + s.tokens, 0),
    noMarket: done.reduce((n, s) => n + s.noMarket.count, 0),
    noMarketSol: depositsSol(done.reduce((n, s) => n + s.noMarket.depositsLamports, 0)),
    memes: done.reduce((n, s) => n + s.memes.count, 0),
    memesUsd: done.reduce((n, s) => n + s.memes.saleUsd, 0),
    // Every wallet's tokens in one fan: the ones with a market first, then the rest.
    rays: done.flatMap((s) => s.rays).sort((a, b) => b - a),
  };

  return (
    <main className="scan">
      <header>
        <h1>
          <a href="/" className="home">
            pristine
          </a>
        </h1>
        <p className="tag">
          Scan several wallets at once: their memecoins, and the tokens with no market left.
        </p>
      </header>

      <form onSubmit={submit} className="batch-form">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`Wallet addresses, one per line (up to ${MAX_WALLETS})`}
          rows={4}
          spellCheck={false}
        />
        <button type="submit" className="primary" disabled={running}>
          {running ? "Scanning…" : "Scan"}
        </button>
      </form>
      {error && <p className="error">{error}</p>}

      {lines.length > 0 && (
        <>
          <div className="scan-top">
            <ScanFan rays={total.rays} />
            <p className="small">
              One ray per token across {done.length} of {lines.length} wallets, {total.tokens} in all: colour if it still
              has a market, a dashed line if not.
            </p>
          </div>
          <table className="review batch">
            <thead>
              <tr>
                <th>Wallet</th>
                <th>Tokens</th>
                <th>Memecoins</th>
                <th>No real market</th>
                <th>
                  <span className="sr-only">Clean</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const s = l.scan;
                return (
                  <tr key={l.wallet}>
                    <td>
                      <a href={`/scan/${l.wallet}`}>
                        <code>{shortWallet(l.wallet)}</code>
                      </a>
                    </td>
                    {s ? (
                      <>
                        <td>{s.tokens}</td>
                        <td>
                          {s.memes.count}
                          <div className="muted small">≈ {usdText(s.memes.saleUsd)}</div>
                        </td>
                        <td>
                          {s.noMarket.count}
                          <div className="muted small">{solText(depositsSol(s.noMarket.depositsLamports))} SOL locked</div>
                        </td>
                        <td className="small">
                          <a href={`/?wallet=${l.wallet}&mode=memes`}>Memecoins</a>
                          <br />
                          <a href={`/?wallet=${l.wallet}`}>Dead tokens</a>
                        </td>
                      </>
                    ) : (
                      <td colSpan={4} className="muted small">
                        {l.state === "waiting"
                          ? "Waiting"
                          : l.state === "scanning"
                            ? "Scanning with CoinGecko…"
                            : l.state === "limited"
                              ? "Too many new scans this minute; carrying on in a moment…"
                              : `Couldn't scan: ${l.error}`}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            {done.length > 1 && (
              <tfoot>
                <tr>
                  <td>All {done.length}</td>
                  <td>{total.tokens}</td>
                  <td>
                    {total.memes}
                    <div className="muted small">≈ {usdText(total.memesUsd)}</div>
                  </td>
                  <td>
                    {total.noMarket}
                    <div className="muted small">{solText(total.noMarketSol)} SOL locked</div>
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
          <p className="small">
            Memecoins by CoinGecko's categories, with what they might sell for in the liquidity they have. No real
            market: under $1,000 of liquidity, with the SOL locked in those tokens' accounts. Estimates from CoinGecko
            data; pristine gets real quotes before selling anything, and judges which tokens are dead from their trading.
          </p>
          <p>
            To clean them, <a href="/">connect Phantom</a> as the first wallet. When it's done, switch account in Phantom
            and the next is prepared straight away, with a running total.
          </p>
        </>
      )}

      <footer className="muted">
        Data provided by CoinGecko · Nothing here signs or sends anything · Something wrong?{" "}
        <a href="https://x.com/jooskiii" target="_blank" rel="noopener noreferrer">
          @jooskiii on X
        </a>
      </footer>
      <GuideLines />
      <SoundToggle />
    </main>
  );
}
