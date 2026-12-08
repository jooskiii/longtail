// Phantom's injected provider: the only wallet supported for now.
import type { VersionedTransaction } from "@solana/web3.js";

export interface PhantomProvider {
  isPhantom?: boolean;
  publicKey: { toBase58(): string } | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: { toBase58(): string } }>;
  disconnect?(): Promise<void>;
  /** "accountChanged" fires when the user switches account in Phantom: the new key, or null if it isn't connected here. */
  on?(event: "accountChanged", handler: (publicKey: { toBase58(): string } | null) => void): void;
  off?(event: "accountChanged", handler: (publicKey: { toBase58(): string } | null) => void): void;
  removeListener?(event: "accountChanged", handler: (publicKey: { toBase58(): string } | null) => void): void;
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

export const phantom = (): PhantomProvider | null => (window.phantom?.solana?.isPhantom ? window.phantom.solana : null);
