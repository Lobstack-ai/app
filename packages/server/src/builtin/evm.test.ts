import { describe, expect, it } from 'vitest';
import {
  EVM_CHAINS,
  balanceOfCallData,
  formatUnits,
  keccak256Hex,
  parseEvmAddress,
  parseHexUint,
  toChecksumAddress,
} from './evm.js';

describe('keccak-256', () => {
  it('matches the published vectors (Ethereum’s Keccak, not SHA3-256)', () => {
    expect(keccak256Hex('')).toBe('c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
    expect(keccak256Hex('abc')).toBe('4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
    // The `balanceOf(address)` selector is the first four bytes of its signature's hash.
    expect(keccak256Hex('balanceOf(address)').slice(0, 8)).toBe('70a08231');
  });
});

describe('EVM addresses', () => {
  // The EIP-55 test vectors.
  const VECTORS = [
    '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
    '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
    '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
    '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
  ];

  it('produces the EIP-55 checksum', () => {
    for (const v of VECTORS) expect(toChecksumAddress(v.toLowerCase())).toBe(v);
  });

  it('accepts all-lowercase and all-uppercase, and returns the checksummed form', () => {
    expect(parseEvmAddress(VECTORS[0]!.toLowerCase())).toEqual({ ok: true, address: VECTORS[0] });
    expect(parseEvmAddress(`0x${VECTORS[0]!.slice(2).toUpperCase()}`)).toEqual({ ok: true, address: VECTORS[0] });
    expect(parseEvmAddress(`  ${VECTORS[1]}  `)).toEqual({ ok: true, address: VECTORS[1] });
  });

  it('refuses a mixed-case address whose checksum fails: a mistyped character', () => {
    const typo = VECTORS[0]!.replace('aAeb', 'aaeb');
    const out = parseEvmAddress(typo);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/fails its checksum/);
  });

  it('refuses what is not an address, and names a private key or phrase for what it is', () => {
    for (const bad of ['', '0x', '0x123', 'd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', '0xZZ' + 'a'.repeat(38), 'vitalik.eth']) {
      expect(parseEvmAddress(bad).ok, bad).toBe(false);
    }
    // A 32-byte private key is 64 hex characters: not an address, and not accepted as one.
    expect(parseEvmAddress(`0x${'ab'.repeat(32)}`).ok).toBe(false);
  });

  it('has only checksummed, verified token contracts on every chain', () => {
    const seen = new Set<string>();
    for (const chain of EVM_CHAINS) {
      expect(chain.rpc.length, chain.id).toBeGreaterThanOrEqual(2);
      for (const url of chain.rpc) expect(url, chain.id).toMatch(/^https:\/\//);
      for (const t of chain.tokens) {
        expect(toChecksumAddress(t.address), `${chain.id} ${t.symbol}`).toBe(t.address);
        expect(t.decimals).toBe(6);
        seen.add(`${chain.id}:${t.symbol}`);
      }
    }
    // Pinned so a change to the list is a decision somebody reviews.
    expect([...seen].sort()).toEqual([
      'arbitrum:USDC',
      'arbitrum:USDT0',
      'base:USDC',
      'ethereum:USDC',
      'ethereum:USDT',
      'optimism:USDC',
      'optimism:USDT0',
      'polygon:USDC',
      'polygon:USDT0',
    ]);
    expect(EVM_CHAINS.map((c) => c.chainId)).toEqual([1, 8453, 42161, 10, 137]);
  });
});

describe('encoding and parsing', () => {
  it('builds balanceOf call data', () => {
    expect(balanceOfCallData('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045')).toBe(
      '0x70a08231000000000000000000000000d8da6bf26964af9d7eed9e03e53415d37aa96045',
    );
  });

  it('parses hex quantities and 32-byte words, and refuses anything else', () => {
    expect(parseHexUint('0x0')).toBe(0n);
    expect(parseHexUint('0x4f6a1c9a8b3e2d5c')).toBe(0x4f6a1c9a8b3e2d5cn);
    expect(parseHexUint(`0x${'0'.repeat(56)}0bebc200`)).toBe(200_000_000n);
    expect(() => parseHexUint('0x')).toThrow(/returned nothing/);
    expect(() => parseHexUint(12)).toThrow(/hex number/);
    expect(() => parseHexUint('1234')).toThrow(/hex number/);
    expect(() => parseHexUint(`0x${'f'.repeat(65)}`)).toThrow(/256 bits/);
  });

  it('formats units exactly, with no floating point', () => {
    expect(formatUnits(0n, 18)).toBe('0');
    expect(formatUnits(1n, 18)).toBe('0.000000000000000001');
    expect(formatUnits(5_721_681_785_331_996_621n, 18)).toBe('5.721681785331996621');
    expect(formatUnits(1_234_500_000n, 6)).toBe('1234.5');
    expect(formatUnits(2n ** 255n, 6)).toMatch(/^\d+\.\d+$/);
  });
});
