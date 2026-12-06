import { useState, type FormEvent } from "react";
import { isPubkey } from "../worker/validate";
import { fetchHoldings, fetchTokenAccounts, LAMPORTS_PER_SOL, type Holding, type TokenAccount } from "./api";

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "done"; accounts: TokenAccount[]; holdings: Holding[]; holdingsError: string | null };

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
      setState({
        status: "done",
        accounts: accounts.value,
        holdings: holdings.status === "fulfilled" ? holdings.value : [],
        holdingsError: holdings.status === "rejected" ? String(holdings.reason?.message ?? holdings.reason) : null,
      });
    } catch (err) {
      setState({ status: "error", message: err instanceof Error ? err.message : "Scan failed" });
    }
  }

  return (
    <main>
      <header>
        <h1>Rug Removal</h1>
        <p className="tag">working title · built for the CoinGecko × Superteam Long Tail hackathon</p>
      </header>

      <p>
        Paste any Solana wallet address to see which tokens in it are dead, the evidence for each verdict, and how much
        SOL is locked in its token accounts. Read-only: nothing to connect, nothing to sign. We never ask for a seed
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

function Results({ accounts, holdings, holdingsError }: Extract<State, { status: "done" }>) {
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
          <strong>{accounts.length}</strong> token accounts ({accounts.filter((a) => a.program === "token-2022").length}{" "}
          Token-2022)
        </li>
        <li>
          <strong>{empty.length}</strong> empty, holding <strong>{sol(lockedInEmpty)} SOL</strong> in deposits that
          closing them would return
        </li>
        <li>
          <strong>{sol(lockedTotal)} SOL</strong> locked across all token accounts
        </li>
        {frozen > 0 && (
          <li>
            <strong>{frozen}</strong> frozen by the token issuer (can't be closed)
          </li>
        )}
      </ul>

      <h2>Holdings CoinGecko can see</h2>
      {holdingsError ? (
        <p className="error">Couldn't load CoinGecko data: {holdingsError}</p>
      ) : (
        <>
          <p className="muted">
            {holdings.length} tokens with a balance, {listed} of them listed coins on CoinGecko.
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
        </>
      )}
    </section>
  );
}
