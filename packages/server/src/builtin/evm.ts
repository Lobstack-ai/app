/*
 * EVM ADDRESSES AND BALANCES, READ-ONLY.
 *
 * Everything the watch-only wallet needs to know about Ethereum-style chains,
 * with no dependency: address checking (including the EIP-55 checksum, which
 * needs Keccak-256 -- Node's `sha3-256` is the standardised SHA-3, whose
 * padding differs, so it cannot stand in), the chains and their public RPC
 * endpoints, the stablecoin contracts, and turning raw JSON-RPC answers into
 * numbers a person can read.
 *
 * There is no signing anywhere in this file, and no field for a key: an
 * address is public, and a balance is a public read.
 */

/* ------------------------------------------------------------------ */
/* Keccak-256                                                          */
/* ------------------------------------------------------------------ */

const MASK = (1n << 64n) - 1n;

const ROUND_CONSTANTS = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

/** Rotation offsets, indexed [x][y]. */
const ROTATIONS = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];

const rotl = (v: bigint, n: number): bigint =>
  n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & MASK;

function keccakF(a: bigint[]): void {
  for (const rc of ROUND_CONSTANTS) {
    // θ
    const c = [0, 1, 2, 3, 4].map((x) => a[x]! ^ a[x + 5]! ^ a[x + 10]! ^ a[x + 15]! ^ a[x + 20]!);
    for (let x = 0; x < 5; x += 1) {
      const d = c[(x + 4) % 5]! ^ rotl(c[(x + 1) % 5]!, 1);
      for (let y = 0; y < 5; y += 1) a[x + 5 * y] = a[x + 5 * y]! ^ d;
    }
    // ρ and π
    const b = new Array<bigint>(25).fill(0n);
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y]!, ROTATIONS[x]![y]!);
      }
    }
    // χ
    for (let x = 0; x < 5; x += 1) {
      for (let y = 0; y < 5; y += 1) {
        a[x + 5 * y] = b[x + 5 * y]! ^ (~b[((x + 1) % 5) + 5 * y]! & MASK & b[((x + 2) % 5) + 5 * y]!);
      }
    }
    // ι
    a[0] = a[0]! ^ rc;
  }
}

/** Keccak-256 (the pre-standard padding Ethereum uses), as lowercase hex. */
export function keccak256Hex(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const rate = 136;
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  padded.set(bytes);
  // 0x01 after the message, 0x80 on the last byte of the block: the same byte when they meet.
  padded[bytes.length] = 0x01;
  padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) | 0x80;

  const state = new Array<bigint>(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i += 1) {
      let lane = 0n;
      for (let k = 7; k >= 0; k -= 1) lane = (lane << 8n) | BigInt(padded[off + i * 8 + k]!);
      state[i] = state[i]! ^ lane;
    }
    keccakF(state);
  }
  let out = '';
  for (let i = 0; i < 4; i += 1) {
    let lane = state[i]!;
    for (let k = 0; k < 8; k += 1) {
      out += Number(lane & 0xffn).toString(16).padStart(2, '0');
      lane >>= 8n;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Addresses                                                           */
/* ------------------------------------------------------------------ */

/** The EIP-55 mixed-case form of a 20-byte address. */
export function toChecksumAddress(address: string): string {
  const lower = address.toLowerCase().replace(/^0x/, '');
  const hash = keccak256Hex(lower);
  let out = '0x';
  for (let i = 0; i < 40; i += 1) {
    const ch = lower[i]!;
    out += parseInt(hash[i]!, 16) >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

export type ParsedAddress = { ok: true; address: string } | { ok: false; reason: string };

/**
 * An EVM address as a person pasted it, checked.
 *
 * All-lowercase and all-uppercase carry no checksum and are accepted as they
 * are. Mixed case IS a checksum (EIP-55), and one that does not verify is
 * almost always a mistyped character -- which on a watch-only wallet would
 * quietly show somebody else's empty address as yours. So it is refused.
 */
export function parseEvmAddress(input: string): ParsedAddress {
  const raw = input.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    if (/\s/.test(raw) && raw.split(/\s+/).length >= 12) {
      return { ok: false, reason: 'That looks like a recovery phrase. Never share it: paste only the public address (0x…).' };
    }
    return { ok: false, reason: `“${shorten(raw)}” is not an address: it should be 0x followed by 40 hex characters.` };
  }
  const body = raw.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  const checksummed = toChecksumAddress(raw);
  if (mixed && checksummed !== raw) {
    return { ok: false, reason: `${shorten(raw)} fails its checksum, so one character is probably mistyped. Copy it again from the wallet.` };
  }
  return { ok: true, address: checksummed };
}

function shorten(s: string): string {
  return s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s;
}

/* ------------------------------------------------------------------ */
/* Chains and tokens                                                   */
/* ------------------------------------------------------------------ */

export interface EvmToken {
  symbol: string;
  address: string;
  decimals: number;
}

export interface EvmChain {
  id: 'ethereum' | 'base' | 'arbitrum' | 'optimism' | 'polygon';
  name: string;
  chainId: number;
  native: string;
  /** Public JSON-RPC endpoints, no key, tried in order. */
  rpc: string[];
  tokens: EvmToken[];
}

/*
 * THE CONTRACTS, AND WHERE EACH ONE CAME FROM.
 *
 * USDC: Circle's own list (developers.circle.com/stablecoins/usdc-contract-addresses).
 * USDT on Ethereum: Tether's own page (tether.to/en/supported-protocols).
 * USDT on Arbitrum, Optimism and Polygon is USDT0, the omnichain USDT; its
 * token contracts are from USDT0's deployment list
 * (docs.usdt0.to/technical-documentation/deployments), and it is labelled
 * USDT0 so nobody reads it as something it is not. Base has no USDT listed by
 * either, so it has none here.
 *
 * Every address is checked against its EIP-55 checksum in evm.test.ts, and
 * each one's `decimals()` was read on its chain (6, all of them) when it was
 * added.
 *
 * The RPC endpoints are the chain's own public one where it has one (Base,
 * Arbitrum, Optimism), then PublicNode or dRPC. Public endpoints are rate
 * limited and sometimes down, which is why each chain has two and why a
 * failure is reported per chain rather than failing the whole answer.
 */
export const EVM_CHAINS: readonly EvmChain[] = [
  {
    id: 'ethereum',
    name: 'Ethereum',
    chainId: 1,
    native: 'ETH',
    rpc: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'],
    tokens: [
      { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
      { symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
    ],
  },
  {
    id: 'base',
    name: 'Base',
    chainId: 8453,
    native: 'ETH',
    rpc: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com'],
    tokens: [{ symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 }],
  },
  {
    id: 'arbitrum',
    name: 'Arbitrum One',
    chainId: 42161,
    native: 'ETH',
    rpc: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'],
    tokens: [
      { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
      { symbol: 'USDT0', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 },
    ],
  },
  {
    id: 'optimism',
    name: 'OP Mainnet',
    chainId: 10,
    native: 'ETH',
    rpc: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com'],
    tokens: [
      { symbol: 'USDC', address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 },
      { symbol: 'USDT0', address: '0x01bFF41798a0BcF287b996046Ca68b395DbC1071', decimals: 6 },
    ],
  },
  {
    id: 'polygon',
    name: 'Polygon PoS',
    chainId: 137,
    native: 'POL',
    rpc: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'],
    tokens: [
      { symbol: 'USDC', address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
      { symbol: 'USDT0', address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6 },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Encoding and parsing                                                */
/* ------------------------------------------------------------------ */

/** `balanceOf(address)` call data: the selector 0x70a08231 and the address, left-padded. */
export function balanceOfCallData(address: string): string {
  return `0x70a08231${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
}

/**
 * A JSON-RPC hex quantity or a 32-byte word, as a bigint. Throws on anything
 * else, so a malformed answer becomes a clean per-chain error, never a zero.
 */
export function parseHexUint(value: unknown): bigint {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]*$/.test(value)) {
    throw new Error(`expected a hex number, got ${JSON.stringify(value)?.slice(0, 40)}`);
  }
  // `0x` alone is what eth_call returns for an address with no code.
  if (value === '0x') throw new Error('the contract returned nothing');
  if (value.length > 66) throw new Error('the number is longer than 256 bits');
  return BigInt(value);
}

/** 1234500000n with 6 decimals -> "1234.5". Exact: no floating point anywhere. */
export function formatUnits(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${frac ? `.${frac}` : ''}`;
}
