// Input validation shared by the Worker and the browser app.
// Everything that reaches an upstream API passes through one of these checks first.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i] as const));

/** Decode a base58 string. Returns null for anything that is not valid base58. */
export function base58Decode(input: string): Uint8Array | null {
  // 88 characters is the longest a 64-byte transaction signature can be.
  if (input.length === 0 || input.length > 88) return null;
  const bytes: number[] = [];
  for (const ch of input) {
    const value = INDEX.get(ch);
    if (value === undefined) return null;
    let carry = value;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of input) {
    if (ch !== "1") break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

/** True when the string is a 32-byte Solana public key (wallet, mint or pool address). */
export function isPubkey(value: string | null | undefined): value is string {
  if (!value) return false;
  const decoded = base58Decode(value);
  return decoded !== null && decoded.length === 32;
}

/** True when the string is a transaction signature: 64 bytes in base58. */
export function isSignature(value: string | null | undefined): value is string {
  if (!value || value.length < 64) return false;
  const decoded = base58Decode(value);
  return decoded !== null && decoded.length === 64;
}

/** True when the string looks like a CoinGecko coin id: lowercase letters, digits, dots, dashes and underscores. */
export function isCoinId(value: string | null | undefined): value is string {
  return !!value && /^[a-z0-9][a-z0-9._-]{0,99}$/.test(value) && !value.includes("..");
}

/** Parse a whole number within [min, max]; returns null otherwise. */
export function intInRange(value: string | null, min: number, max: number): number | null {
  if (value === null || !/^\d{1,15}$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
}

/** A token amount in base units: digits only, at most u64. */
export function isBaseUnitAmount(value: string | null): value is string {
  if (value === null || !/^\d{1,20}$/.test(value)) return false;
  return BigInt(value) > 0n && BigInt(value) <= 18446744073709551615n;
}
