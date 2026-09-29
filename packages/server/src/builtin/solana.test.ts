import { describe, expect, it } from 'vitest';
import {
  base58Decode,
  formatSol,
  parseLamports,
  parseSignatures,
  parseSolanaAddress,
  parseTokenAccounts,
} from './solana.js';

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

describe('Solana addresses', () => {
  it('decodes base58, leading ones as zero bytes', () => {
    expect(base58Decode('11111111111111111111111111111111')).toEqual(new Uint8Array(32));
    expect(base58Decode(USDC)?.length).toBe(32);
    expect(base58Decode('0OIl')).toBeNull();
    expect(base58Decode('')).toBeNull();
  });

  it('accepts a 32-byte public key', () => {
    expect(parseSolanaAddress(` ${WALLET} `)).toEqual({ ok: true, address: WALLET });
    expect(parseSolanaAddress(USDT)).toEqual({ ok: true, address: USDT });
  });

  it('refuses what is not an address, and names a private key or a phrase', () => {
    for (const bad of ['', 'abc', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', `${WALLET}O`, 'z'.repeat(44)]) {
      expect(parseSolanaAddress(bad).ok, bad).toBe(false);
    }
    const secretKey = '4'.repeat(40) + 'Z'.repeat(47);
    const k = parseSolanaAddress(secretKey);
    expect(k.ok).toBe(false);
    if (!k.ok) expect(k.reason).toMatch(/private key/);
    const phrase = parseSolanaAddress('abandon ability able about above absent absorb abstract absurd abuse access accident');
    expect(phrase.ok).toBe(false);
    if (!phrase.ok) expect(phrase.reason).toMatch(/recovery phrase/);
  });
});

/* Fixtures in the shape Solana's JSON-RPC answers with (trimmed). */
describe('parsing RPC answers', () => {
  it('reads getBalance', () => {
    expect(parseLamports({ context: { slot: 1 }, value: 2_500_000_000 })).toBe(2_500_000_000n);
    expect(formatSol(2_500_000_000n)).toBe('2.5');
    expect(formatSol(1n)).toBe('0.000000001');
    expect(() => parseLamports({ value: '12' })).toThrow(/not a number/);
    expect(() => parseLamports(null)).toThrow(/not a number/);
  });

  it('reads getTokenAccountsByOwner: sums per mint, names USDC and USDT, drops zero balances', () => {
    const account = (mint: string, amount: string, decimals: number): unknown => ({
      pubkey: 'x',
      account: { data: { program: 'spl-token', parsed: { type: 'account', info: { mint, owner: WALLET, tokenAmount: { amount, decimals, uiAmountString: '?' } } } } },
    });
    const holdings = parseTokenAccounts({
      context: { slot: 1 },
      value: [
        account('So1ve5aBcd1111111111111111111111111111111111', '42', 0),
        account(USDC, '1500000', 6),
        account(USDC, '250000', 6),
        account(USDT, '0', 6),
        { account: { data: 'not parsed' } },
      ],
    });
    expect(holdings).toEqual([
      { mint: USDC, symbol: 'USDC', amount: '1.75', decimals: 6 },
      { mint: 'So1ve5aBcd1111111111111111111111111111111111', symbol: null, amount: '42', decimals: 0 },
    ]);
    expect(() => parseTokenAccounts({ value: 'nope' })).toThrow(/not a list/);
  });

  it('reads getSignaturesForAddress', () => {
    const out = parseSignatures([
      { signature: 'sigA', slot: 10, err: null, memo: null, blockTime: 1_790_000_000, confirmationStatus: 'finalized' },
      { signature: 'sigB', slot: 9, err: { InstructionError: [0, 'Custom'] }, memo: 'hi', blockTime: null },
      { slot: 8 },
    ]);
    expect(out).toEqual([
      { signature: 'sigA', time: new Date(1_790_000_000_000).toISOString(), ok: true, memo: null },
      { signature: 'sigB', time: null, ok: false, memo: 'hi' },
    ]);
    expect(() => parseSignatures({})).toThrow(/not a list/);
  });
});
