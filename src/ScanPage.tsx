// /scan/<wallet>: a quick, shareable scan. Three numbers from CoinGecko data,
// a fan with one ray per token, and a way into the full autopsy on the main page.
import { useEffect, useState, type FormEvent } from "react";
import { isPubkey } from "../worker/validate";
import { GuideLines, SoundToggle } from "./GuideLines";
import { depositsSol, liquidationSol, shortWallet, solText, usdText } from "./scanText";
import type { ScanResult } from "./scanTypes";

const COLOURS = ["#82daff", "#f9e471", "#86d59c", "#fbb6ec", "#efbc6b", "#f8ac9e", "#cebeef"];

/** One ray per token, most valuable first: a prism wedge if it has a market, a dashed line if not. */
export function ScanFan({ rays }: { rays: Array<0 | 1> }) {
  const O = { x: 40, y: 300 };
  const R = 270;
  const at = (a: number, r = R) => ({ x: O.x + r * Math.cos((a * Math.PI) / 180), y: O.y + r * Math.sin((a * Math.PI) / 180) });
  const n = Math.max(rays.length, 1);
  const step = 90 / n;
  const gap = Math.min(0.8, step * 0.18);
  let live = 0;
  return (
    <svg className="scan-fan" viewBox="0 0 340 320" aria-hidden="true">
      {rays.length === 0 && (
        <path d={`M${O.x} ${O.y}L${at(-95).x} ${at(-95).y}A${R} ${R} 0 0 1 ${at(-5).x} ${at(-5).y}Z`} className="empty" />
      )}
      {rays.map((market, i) => {
        const a0 = -95 + i * step;
        if (!market) {
          const tip = at(a0 + step / 2);
          return <line key={i} x1={O.x} y1={O.y} x2={tip.x} y2={tip.y} className="dead-ray" />;
        }
        const p = at(a0);
        const q = at(a0 + step - gap);
        return <path key={i} d={`M${O.x} ${O.y}L${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}Z`} fill={COLOURS[(live++ * 3) % 7]} />;
      })}
      <circle cx={O.x} cy={O.y} r="8" className="hub" />
    </svg>
  );
}

export default function ScanPage({ wallet }: { wallet: string }) {
  const valid = isPubkey(wallet);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(valid ? null : "That isn't a valid Solana address.");
  const [copied, setCopied] = useState(false);
  const [other, setOther] = useState("");

  useEffect(() => {
    if (!valid) return;
    document.title = `Wallet scan · ${shortWallet(wallet)} · pristine`;
    fetch(`/api/wallet/${wallet}/scan`)
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error((body as { error?: string } | null)?.error ?? `The scan failed (${r.status}).`);
        setScan(body as ScanResult);
      })
      .catch((e: Error) => setError(e.message));
  }, [wallet, valid]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard refused: the address bar still has the link */
    }
  };
  const scanOther = (e: FormEvent) => {
    e.preventDefault();
    const w = other.trim();
    if (isPubkey(w)) location.assign(`/scan/${w}`);
    else setError("That isn't a valid Solana address.");
  };

  const liq = scan ? liquidationSol(scan) : null;
  return (
    <main className="scan">
      <header>
        <h1>
          <a href="/" className="home">pristine</a>
        </h1>
        <p className="tag">
          A quick scan of {valid ? <code>{shortWallet(wallet)}</code> : "a wallet"}: what its tokens would sell for, its
          memecoins, and the ones with no market left.
        </p>
      </header>

      {error && <p className="error">{error}</p>}
      {valid && !scan && !error && (
        <div className="progress">
          <progress />
          <p>Scanning the wallet with CoinGecko…</p>
        </div>
      )}

      {scan && (
        <>
          <div className="scan-top">
            <ScanFan rays={scan.rays} />
            <p className="small">
              One ray per token, {scan.tokens} in all: colour if it still has a market, a dashed line if not.
              {scan.nonFungible > 0 && ` ${scan.nonFungible} NFTs and collectibles aren't counted.`}
            </p>
          </div>

          <div className="scan-cards">
            <section className="scan-card">
              <h2>Sell everything</h2>
              <p className="big">{liq === null ? `≈ ${usdText(scan.saleUsd)}` : `≈ ${solText(liq)} SOL`}</p>
              <p className="small">
                ≈ {usdText(scan.saleUsd)} from selling every token into the liquidity it has, plus{" "}
                {solText(depositsSol(scan.depositsLamports))} SOL back from closing {scan.tokens + scan.emptyAccounts}{" "}
                accounts. CoinGecko lists the tokens at {usdText(scan.listedUsd)}.
              </p>
            </section>
            <section className="scan-card">
              <h2>Memecoins</h2>
              <p className="big">≈ {usdText(scan.memes.saleUsd)}</p>
              <p className="small">
                {scan.memes.count} {scan.memes.count === 1 ? "memecoin" : "memecoins"} by CoinGecko's categories, listed
                at {usdText(scan.memes.listedUsd)}.
                {scan.memes.unchecked > 0 && ` ${scan.memes.unchecked} smaller tokens weren't checked.`}
              </p>
            </section>
            <section className="scan-card">
              <h2>No real market</h2>
              <p className="big">
                {scan.noMarket.count} of {scan.tokens}
              </p>
              <p className="small">
                Tokens with under $1,000 of liquidity. CoinGecko lists them at {usdText(scan.noMarket.listedUsd)}; they'd
                sell for ≈ {usdText(scan.noMarket.saleUsd)}. {solText(depositsSol(scan.noMarket.depositsLamports))} SOL is
                locked in their accounts.
              </p>
            </section>
          </div>

          <div className="actions">
            <a className="button primary" href={`/?wallet=${wallet}`}>
              Run the full autopsy
            </a>
            <button type="button" onClick={copy}>
              {copied ? "Link copied" : "Copy link"}
            </button>
          </div>
          <p className="small">
            Scanned {new Date(scan.scannedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}. Sale
            estimates treat each token as sold at once into its pools' liquidity, before fees; the full autopsy gets real
            quotes and judges which tokens are dead from their trading.
            {scan.partial && " This wallet is large, so part of it wasn't scanned."}
          </p>
        </>
      )}

      <form onSubmit={scanOther}>
        <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Scan another wallet address" spellCheck={false} />
        <button type="submit">Scan</button>
      </form>
      <p className="small">
        <a href={valid ? `/scan?wallets=${wallet}` : "/scan"}>Scan several wallets at once</a>
      </p>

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
