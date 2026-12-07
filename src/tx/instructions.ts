// Hand-built SPL Token / Token-2022 instructions. Only the two longtail needs:
// burn (destroy the user's own leftover tokens) and close (return the deposit to
// the user's own wallet). No approve, delegate, transfer or set-authority.
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";

export const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const TOKEN_2022_PROGRAM = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const COMPUTE_BUDGET_PROGRAM = new PublicKey("ComputeBudget111111111111111111111111111111");
export const JUPITER_PROGRAM = new PublicKey("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");

const BURN = 8;
const CLOSE_ACCOUNT = 9;
const SET_COMPUTE_UNIT_LIMIT = 2;
const SET_COMPUTE_UNIT_PRICE = 3;
const SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 4;
/** The runtime's default and maximum for loaded account data per transaction (64 MiB). */
export const MAX_LOADED_ACCOUNTS_DATA_BYTES = 64 * 1024 * 1024;

function u64le(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value, true);
  return out;
}

function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

/** CloseAccount: the deposit always goes back to the owner's own wallet. */
export function closeAccountIx(account: PublicKey, owner: PublicKey, programId: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: true }, // destination = owner
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([CLOSE_ACCOUNT]),
  });
}

const TRANSFER_FEE_EXTENSION = 26;
const HARVEST_WITHHELD_TOKENS_TO_MINT = 4;

/**
 * Token-2022 only, permissionless. Moves transfer fees withheld in the owner's
 * account (owed to the token's fee authority, never the owner's own balance)
 * into the mint, because an account holding withheld fees can't be closed.
 */
export function harvestWithheldToMintIx(mint: PublicKey, account: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: TOKEN_2022_PROGRAM,
    keys: [
      { pubkey: mint, isSigner: false, isWritable: true },
      { pubkey: account, isSigner: false, isWritable: true },
    ],
    data: Buffer.from([TRANSFER_FEE_EXTENSION, HARVEST_WITHHELD_TOKENS_TO_MINT]),
  });
}

/** Burn the owner's own balance so the account can be closed. */
export function burnIx(
  account: PublicKey,
  mint: PublicKey,
  owner: PublicKey,
  amount: bigint,
  programId: PublicKey,
): TransactionInstruction {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([BURN, ...u64le(amount)]),
  });
}

export function computeUnitLimitIx(units: number): TransactionInstruction {
  return new TransactionInstruction({
    programId: COMPUTE_BUDGET_PROGRAM,
    keys: [],
    data: Buffer.from([SET_COMPUTE_UNIT_LIMIT, ...u32le(units)]),
  });
}

export function computeUnitPriceIx(microLamports: bigint): TransactionInstruction {
  return new TransactionInstruction({
    programId: COMPUTE_BUDGET_PROGRAM,
    keys: [],
    data: Buffer.from([SET_COMPUTE_UNIT_PRICE, ...u64le(microLamports)]),
  });
}

/** Phantom asks for this to be set explicitly so it can predict the transaction. */
export function loadedAccountsDataSizeLimitIx(bytes: number): TransactionInstruction {
  return new TransactionInstruction({
    programId: COMPUTE_BUDGET_PROGRAM,
    keys: [],
    data: Buffer.from([SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT, ...u32le(bytes)]),
  });
}
