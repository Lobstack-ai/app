/*
 * SOLANA ADDRESSES AND BALANCES, READ-ONLY.
 *
 * Address checking (base58, exactly 32 bytes), the public RPC endpoints, and
 * turning `getBalance`, `getTokenAccountsByOwner` and
 * `getSignaturesForAddress` answers into plain values. No signing, no key.
 */

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Base58 (Bitcoin alphabet) to bytes, or null when it is not base58. */
export function base58Decode(input: string): Uint8Array | null {
  if (input.length === 0) return null;
  let value = 0n;
  for (const ch of input) {
    const digit = ALPHABET.indexOf(ch);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn));
    value >>= 8n;
  }
  // Each leading '1' is a leading zero byte.
  for (const ch of input) {
    if (ch !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export type ParsedAddress = { ok: true; address: string } | { ok: false; reason: string };

/** A Solana address (a base58 public key of 32 bytes) as a person pasted it, checked. */
export function parseSolanaAddress(input: string): ParsedAddress {
  const raw = input.trim();
  if (/\s/.test(raw) && raw.split(/\s+/).length >= 12) {
    return { ok: false, reason: 'That looks like a recovery phrase. Never share it: paste only the public address.' };
  }
  const bytes = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(raw) ? base58Decode(raw) : null;
  if (!bytes || bytes.length !== 32) {
    // A 64-byte secret key in base58 is 87 or 88 characters: say so rather than "not an address".
    if (/^[1-9A-HJ-NP-Za-km-z]{85,90}$/.test(raw)) {
      return { ok: false, reason: 'That is a private key, not an address. Never share it: paste only the public address.' };
    }
    const shown = raw.length > 16 ? `${raw.slice(0, 8)}…${raw.slice(-6)}` : raw;
    return { ok: false, reason: `“${shown}” is not a Solana address: it should be 32 to 44 base58 characters.` };
  }
  return { ok: true, address: raw };
}

/*
 * Solana's own public endpoint first (rate limited, and says so in its docs),
 * then PublicNode.
 */
export const SOLANA_RPC: readonly string[] = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];

/** The two token programs: classic SPL Token, and Token-2022. */
export const TOKEN_PROGRAMS: readonly string[] = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
];

/*
 * Mints worth naming. USDC from Circle's list, USDT from Tether's page (the
 * same sources as evm.ts). Anything else is shown by its mint address, which
 * is the honest thing to show: a token's name is whatever its creator typed.
 */
export const KNOWN_MINTS: Readonly<Record<string, string>> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
};

export const LAMPORTS_PER_SOL = 1_000_000_000n;

/** `getBalance` -> lamports. */
export function parseLamports(result: unknown): bigint {
  const value = (result as { value?: unknown } | null)?.value;
  // Above 2^53 lamports (about nine million SOL) JSON has already rounded it; the rounding is kept, not refused.
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error('the balance in the answer was not a number');
  }
  return BigInt(value);
}

export interface TokenHolding {
  mint: string;
  symbol: string | null;
  amount: string;
  decimals: number;
}

/**
 * `getTokenAccountsByOwner` with `jsonParsed` -> one line per mint, summed
 * over the owner's accounts, zero balances left out.
 */
export function parseTokenAccounts(result: unknown): TokenHolding[] {
  const value = (result as { value?: unknown } | null)?.value;
  if (!Array.isArray(value)) throw new Error('the token accounts in the answer were not a list');
  const byMint = new Map<string, { raw: bigint; decimals: number }>();
  for (const item of value) {
    const info = (item as { account?: { data?: { parsed?: { info?: unknown } } } })?.account?.data?.parsed?.info as
      | { mint?: unknown; tokenAmount?: { amount?: unknown; decimals?: unknown } }
      | undefined;
    const mint = info?.mint;
    const amount = info?.tokenAmount?.amount;
    const decimals = info?.tokenAmount?.decimals;
    if (typeof mint !== 'string' || typeof amount !== 'string' || !/^\d+$/.test(amount) || typeof decimals !== 'number') {
      continue;
    }
    const prev = byMint.get(mint);
    byMint.set(mint, { raw: (prev?.raw ?? 0n) + BigInt(amount), decimals });
  }
  const out: TokenHolding[] = [];
  for (const [mint, { raw, decimals }] of byMint) {
    if (raw === 0n) continue;
    out.push({ mint, symbol: KNOWN_MINTS[mint] ?? null, amount: formatAmount(raw, decimals), decimals });
  }
  // Named tokens first, then by mint, so the answer is stable.
  return out.sort((a, b) => Number(b.symbol !== null) - Number(a.symbol !== null) || a.mint.localeCompare(b.mint));
}

export interface SignatureEntry {
  signature: string;
  time: string | null;
  ok: boolean;
  memo: string | null;
}

/** `getSignaturesForAddress` -> the recent transactions, newest first. */
export function parseSignatures(result: unknown): SignatureEntry[] {
  if (!Array.isArray(result)) throw new Error('the transactions in the answer were not a list');
  return result
    .filter((r): r is { signature: string; blockTime?: unknown; err?: unknown; memo?: unknown } =>
      typeof (r as { signature?: unknown })?.signature === 'string',
    )
    .map((r) => ({
      signature: r.signature,
      time: typeof r.blockTime === 'number' ? new Date(r.blockTime * 1000).toISOString() : null,
      ok: r.err === null || r.err === undefined,
      memo: typeof r.memo === 'string' ? r.memo : null,
    }));
}

function formatAmount(raw: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const frac = (raw % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${(raw / base).toString()}${frac ? `.${frac}` : ''}`;
}

export function formatSol(lamports: bigint): string {
  return formatAmount(lamports, 9);
}
