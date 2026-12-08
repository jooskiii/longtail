// Phantom's injected provider: the only wallet supported for now.
import type { VersionedTransaction } from "@solana/web3.js";

export interface PhantomProvider {
  isPhantom?: boolean;
  publicKey: { toBase58(): string } | null;
  connect(): Promise<{ publicKey: { toBase58(): string } }>;
  disconnect?(): Promise<void>;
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
