import { useState, type FormEvent } from "react";
import { isPubkey } from "../worker/validate";
import {
  fetchHoldings,
  fetchMintSupplies,
  fetchTokenAccounts,
  LAMPORTS_PER_SOL,
  type Holding,
  type TokenAccount,
} from "./api";
import { splitByScope } from "./scope";

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "done";
      /** Fungible token accounts only; NFTs are out of scope. */
      accounts: TokenAccount[];
      nftCount: number;
      /** 0-decimal tokens with supply > 1 that CoinGecko has no data on. */
      collectibleCount: number;
      /** CoinGecko holdings for fungible mints only. */
      holdings: Holding[];
      holdingsError: string | null;
    };

const sol = (lamports: number) => (lamports / LAMPORTS_PER_SOL).toFixed(4);
const usd = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("en-GB", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

// Junk tokens often carry phishing text in their names. Show it as plain text, shortened, never as a link.
const safeLabel = (s: string | null) => (s ? (s.length > 32 ? `${s.slice(0, 31)}…` : s) : "—");

export default function App() {
  const [address, setAddress] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });

  async function scan(event: FormEvent) {
    event.preventDefault();
    const owner = address.trim();
    if (!isPubkey(owner)) {
      setState({ status: "error", message: "That isn't a valid Solana address." });
      return;
    }
    setState({ status: "loading" });
    try {
      const [accounts, holdings] = await Promise.allSettled([fetchTokenAccounts(owner), fetchHoldings(owner)]);
      if (accounts.status === "rejected") throw accounts.reason;

      // Only 0-decimal mints can be NFTs or collectibles, so only those need a supply lookup.
      // If the lookup fails, splitByScope falls back to the account's own balance.
      const zeroDecimalMints = [...new Set(accounts.value.filter((a) => a.decimals === 0).map((a) => a.mint))];
      const supplies = await fetchMintSupplies(zeroDecimalMints).catch(() => new Map<string, string>());

      // Mints CoinGecko returned anything for. null when CoinGecko couldn't be reached,
      // in which case 0-decimal tokens with supply > 1 stay in scope rather than being hidden.
      const coingeckoKnown =
        holdings.status === "fulfilled"
          ? new Set(
              holdings.value
                .filter((h) => h.name || h.symbol || h.coingeckoId || h.valueUsd !== null || h.reserveUsd !== null)
                .map((h) => h.address),
            )
          : null;

      const { fungible, nft, collectible } = splitByScope(accounts.value, supplies, coingeckoKnown);
      const inScope = new Set(fungible.map((a) => a.mint));

      setState({
        status: "done",
        accounts: fungible,
        nftCount: nft.length,
        collectibleCount: collectible.length,
        holdings: holdings.status === "fulfilled" ? holdings.value.filter((h) => inScope.has(h.address)) : [],
        holdingsError: holdings.status === "rejected" ? String(holdings.reason?.message ?? holdings.reason) : null,
      });
    } catch (err) {
      setState({ status: "error", message: err instanceof Error ? err.message : "Scan failed" });
    }
  }

  return (
    <main>
      <header>
        <h1>longtail</h1>
        <p className="tag">working title · built for the CoinGecko × Superteam Long Tail hackathon</p>
      </header>

      <p>
        Paste any Solana wallet address to see which fungible tokens in it are dead, the evidence for each verdict, and
        how much SOL is locked in their token accounts. Read-only: nothing to connect, nothing to sign. We never ask for a seed
        phrase.
      </p>

      <form onSubmit={scan}>
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Solana wallet address"
          spellCheck={false}
          autoComplete="off"
          aria-label="Solana wallet address"
        />
        <button type="submit" disabled={state.status === "loading"}>
          {state.status === "loading" ? "Scanning…" : "Scan"}
        </button>
      </form>

      {state.status === "error" && <p className="error">{state.message}</p>}
      {state.status === "done" && <Results {...state} />}

      <footer>
        <p>
          Market and onchain token data provided by{" "}
          <a href="https://www.coingecko.com/en/api/" target="_blank" rel="noopener noreferrer">
            CoinGecko API
          </a>
          . Account data read directly from Solana.
        </p>
        <p className="muted">Early build. The dead/alive classifier and cleanup flow are in progress.</p>
      </footer>
    </main>
  );
}

function Results({ accounts, nftCount, collectibleCount, holdings, holdingsError }: Extract<State, { status: "done" }>) {
  const empty = accounts.filter((a) => a.amountRaw === "0" && !a.frozen);
  const lockedInEmpty = empty.reduce((sum, a) => sum + a.lamports, 0);
  const lockedTotal = accounts.reduce((sum, a) => sum + a.lamports, 0);
  const frozen = accounts.filter((a) => a.frozen).length;
  const listed = holdings.filter((h) => h.coingeckoId !== null).length;

  return (
    <section>
      <h2>Token accounts</h2>
      <ul className="stats">
        <li>
          <strong>{accounts.length}</strong> fungible token accounts (
          {accounts.filter((a) => a.program === "token-2022").length} Token-2022)
        </li>
        <li>
          <strong>{empty.length}</strong> empty, holding <strong>{sol(lockedInEmpty)} SOL</strong> in deposits that
          closing them would return
        </li>
        <li>
          <strong>{sol(lockedTotal)} SOL</strong> locked across these accounts
        </li>
        {frozen > 0 && (
          <li>
            <strong>{frozen}</strong> frozen by the token issuer (can't be closed)
          </li>
        )}
      </ul>
      {nftCount + collectibleCount > 0 && (
        <p className="muted">
          Not shown: {nftCount} NFT{nftCount === 1 ? "" : "s"}
          {collectibleCount > 0 &&
            ` and ${collectibleCount} collectible${collectibleCount === 1 ? "" : "s"} (no decimals, no CoinGecko data)`}
          . longtail covers fungible tokens only.
        </p>
      )}

      <h2>Holdings CoinGecko can see</h2>
      {holdingsError ? (
        <p className="error">Couldn't load CoinGecko data: {holdingsError}</p>
      ) : (
        <>
          <p className="muted">
            {holdings.length} fungible tokens, {listed} of them listed coins on CoinGecko.
          </p>
          <table>
            <thead>
              <tr>
                <th>Token</th>
                <th>Your value</th>
                <th>Liquidity (all pools)</th>
                <th>Listed coin</th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((h) => (
                <tr key={h.address}>
                  <td title={h.address}>
                    {safeLabel(h.symbol)} <span className="muted">{safeLabel(h.name)}</span>
                  </td>
                  <td>{usd(h.valueUsd)}</td>
                  <td>{usd(h.reserveUsd)}</td>
                  <td>{h.coingeckoId ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Data provided by CoinGecko</p>
        </>
      )}
    </section>
  );
}
