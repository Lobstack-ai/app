/**
 * Reading a payment network: clients, balances, simulation, receipts.
 *
 * Nothing here signs. Signing is in wallet.ts, and only for a payment that has
 * a plan (transfer.ts, x402.ts).
 */
import {
  createPublicClient,
  decodeEventLog,
  defineChain,
  encodeFunctionData,
  erc20Abi,
  fallback,
  http,
  type Chain,
  type Hex,
  type PublicClient,
} from 'viem';
import { fromAtomic, type BalanceChange, type PaymentNetwork } from '@harness/core';

/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export interface ChainDeps {
  /** For tests: a fetch to answer JSON-RPC with. */
  fetchImpl?: typeof fetch;
}

const chains = new Map<string, Chain>();

export function chainFor(network: PaymentNetwork): Chain {
  let c = chains.get(network.id);
  if (!c) {
    c = defineChain({
      id: network.chainId,
      name: network.name,
      nativeCurrency: { name: network.native.symbol, symbol: network.native.symbol, decimals: network.native.decimals },
      rpcUrls: { default: { http: [...network.rpc] } },
      blockExplorers: { default: { name: 'Explorer', url: network.explorer } },
      testnet: network.testnet,
    });
    chains.set(network.id, c);
  }
  return c;
}

export function transportFor(network: PaymentNetwork, deps: ChainDeps = {}) {
  const opts = deps.fetchImpl ? { fetchFn: deps.fetchImpl, timeout: 15_000 } : { timeout: 15_000 };
  return fallback(network.rpc.map((url) => http(url, opts)));
}

export function publicClient(network: PaymentNetwork, deps: ChainDeps = {}): PublicClient {
  return createPublicClient({ chain: chainFor(network), transport: transportFor(network, deps) }) as PublicClient;
}

/** The first RPC, which is the one that answers eth_simulateV1 (checked 2026-10-07). */
function simulationClient(network: PaymentNetwork, deps: ChainDeps): PublicClient {
  const opts = deps.fetchImpl ? { fetchFn: deps.fetchImpl, timeout: 15_000 } : { timeout: 15_000 };
  return createPublicClient({ chain: chainFor(network), transport: http(network.rpc[0], opts) }) as PublicClient;
}

export async function balancesOf(
  network: PaymentNetwork,
  address: `0x${string}`,
  deps: ChainDeps = {},
): Promise<{ native: bigint; usdc: bigint }> {
  const client = publicClient(network, deps);
  const [native, usdc] = await Promise.all([
    client.getBalance({ address }),
    client.readContract({ address: network.usdc.address, abi: erc20Abi, functionName: 'balanceOf', args: [address] }),
  ]);
  return { native, usdc: usdc as bigint };
}

export function usdcTransferData(to: `0x${string}`, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
}

interface RawLog {
  address: string;
  topics: string[];
  data: string;
}

/** ERC-20 Transfer logs as balance changes: one negative for the sender, one positive for the receiver. */
export function transfersFromLogs(logs: readonly RawLog[], decimalsFor: (asset: string) => number): BalanceChange[] {
  const out: BalanceChange[] = [];
  for (const log of logs) {
    if (log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC || log.topics.length < 3) continue;
    try {
      const ev = decodeEventLog({ abi: erc20Abi, data: log.data as Hex, topics: log.topics as [Hex, ...Hex[]] });
      if (ev.eventName !== 'Transfer') continue;
      const { from, to, value } = ev.args as { from: string; to: string; value: bigint };
      const decimals = decimalsFor(log.address);
      out.push({ address: from.toLowerCase(), asset: log.address.toLowerCase(), delta: (-value).toString(), decimals });
      out.push({ address: to.toLowerCase(), asset: log.address.toLowerCase(), delta: value.toString(), decimals });
    } catch {
      /* not an ERC-20 Transfer after all (an ERC-721 has a fourth topic) */
    }
  }
  return out;
}

export interface SimulatedCall {
  ok: boolean;
  error?: string;
  logs: RawLog[];
}

/**
 * Run calls against the latest block without sending anything (eth_simulateV1).
 *
 * Monad reports a simulated call's gasUsed as the whole gas it was given (it
 * charges on the limit), so gas comes from eth_estimateGas, never from here.
 */
export async function simulateCalls(
  network: PaymentNetwork,
  calls: readonly { from: `0x${string}`; to: `0x${string}`; data: Hex }[],
  deps: ChainDeps = {},
): Promise<SimulatedCall[]> {
  const client = simulationClient(network, deps);
  type Block = { calls: { status: string; logs?: RawLog[]; error?: { message?: string }; returnData?: string }[] };
  const result = (await client.request({
    method: 'eth_simulateV1' as never,
    params: [{ blockStateCalls: [{ calls: calls.map((c) => ({ from: c.from, to: c.to, data: c.data })) }] }, 'latest'] as never,
  })) as unknown as Block[];
  const block = result?.[0];
  if (!block || !Array.isArray(block.calls)) throw new Error('the network gave no simulation result');
  return block.calls.map((c) => ({
    ok: c.status === '0x1',
    ...(c.status === '0x1' ? {} : { error: c.error?.message || revertReason(c.returnData) || 'it would revert' }),
    logs: c.logs ?? [],
  }));
}

/** `Error(string)` out of revert data, when there is one. */
function revertReason(data: string | undefined): string | null {
  if (!data || !data.startsWith('0x08c379a0') || data.length < 138) return null;
  try {
    const len = Number.parseInt(data.slice(74, 138), 16);
    return Buffer.from(data.slice(138, 138 + len * 2), 'hex').toString('utf8') || null;
  } catch {
    return null;
  }
}

export interface ReceiptCheck {
  ok: boolean;
  status: 'success' | 'reverted' | 'missing';
  transfers: BalanceChange[];
  blockNumber: bigint | null;
}

export async function readReceipt(
  network: PaymentNetwork,
  hash: `0x${string}`,
  deps: ChainDeps & { waitMs?: number } = {},
): Promise<ReceiptCheck> {
  const client = publicClient(network, deps);
  try {
    const receipt = deps.waitMs
      ? await client.waitForTransactionReceipt({ hash, timeout: deps.waitMs, pollingInterval: 400 })
      : await client.getTransactionReceipt({ hash });
    const transfers = transfersFromLogs(
      receipt.logs.map((l) => ({ address: l.address, topics: l.topics as string[], data: l.data })),
      (asset) => (asset.toLowerCase() === network.usdc.address.toLowerCase() ? network.usdc.decimals : 18),
    );
    return { ok: receipt.status === 'success', status: receipt.status, transfers, blockNumber: receipt.blockNumber };
  } catch {
    return { ok: false, status: 'missing', transfers: [], blockNumber: null };
  }
}

const AUTHORIZATION_STATE_ABI = [
  {
    type: 'function',
    name: 'authorizationState',
    stateMutability: 'view',
    inputs: [
      { name: 'authorizer', type: 'address' },
      { name: 'nonce', type: 'bytes32' },
    ],
    outputs: [{ type: 'bool' }],
  },
] as const;

/** How far past an authorization's end the chain's own clock must be before "never used" is final. */
const AUTHORIZATION_MARGIN_S = 60;

/**
 * What became of a signed EIP-3009 authorization, from the token itself:
 * used (the money moved, exactly as signed), expired unused (it never can), or
 * still open. The clock is the block's, and both answers are read at that one
 * block, so an RPC that trails the chain cannot pair an old answer with a new
 * time. Throws when the chain cannot be read.
 */
export async function authorizationFate(
  network: PaymentNetwork,
  from: `0x${string}`,
  auth: { nonce: `0x${string}`; validBefore: number },
  deps: ChainDeps = {},
): Promise<'used' | 'expired' | 'open'> {
  const client = publicClient(network, deps);
  const block = await client.getBlock({ blockTag: 'latest' });
  const used = await client.readContract({
    address: network.usdc.address,
    abi: AUTHORIZATION_STATE_ABI,
    functionName: 'authorizationState',
    args: [from, auth.nonce],
    blockNumber: block.number,
  });
  if (used) return 'used';
  return Number(block.timestamp) > auth.validBefore + AUTHORIZATION_MARGIN_S ? 'expired' : 'open';
}

/** What a node says to a transaction it already has: an answer, but not a refusal. */
export const ALREADY_KNOWN_RE = /already known|known transaction|already imported|already exists/i;

/**
 * Listen in on a broadcast. The transport tries each RPC in turn, with
 * retries, and reports only the last error, so the error cannot say whether an
 * earlier try was taken. This counts the tries, and how many were answered
 * with a clear "no": a JSON-RPC error that is not "already known" and not an
 * internal error (which says nothing about what became of the transaction).
 * A try that timed out, was cut off, or came back as anything else may have
 * been taken.
 */
export function watchBroadcasts(deps: ChainDeps = {}): { deps: ChainDeps; everyTryRefused: () => boolean } {
  const inner = deps.fetchImpl ?? fetch;
  let tries = 0;
  let refused = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    if (typeof init?.body !== 'string' || !init.body.includes('"eth_sendRawTransaction"')) return inner(input, init);
    tries += 1;
    const res = await inner(input, init);
    try {
      const body = (await res.clone().json()) as { error?: { code?: number; message?: string } } | null;
      const error = res.ok && body && !Array.isArray(body) ? body.error : undefined;
      if (error && error.code !== -32603 && !ALREADY_KNOWN_RE.test(error.message ?? '')) refused += 1;
    } catch {
      /* not JSON: not a clear answer */
    }
    return res;
  };
  return { deps: { ...deps, fetchImpl }, everyTryRefused: () => tries > 0 && refused === tries };
}

/**
 * Has any of the network's RPCs heard of this transaction, waiting or in a block?
 * Each one is asked by itself. 'unsure' when none had it and at least one did not answer.
 */
export async function seenOnChain(network: PaymentNetwork, hash: `0x${string}`, deps: ChainDeps = {}): Promise<'somewhere' | 'nowhere' | 'unsure'> {
  const opts = { ...(deps.fetchImpl ? { fetchFn: deps.fetchImpl } : {}), timeout: 15_000, retryCount: 1 };
  const answers = await Promise.all(
    network.rpc.map(async (url) => {
      try {
        const client = createPublicClient({ chain: chainFor(network), transport: http(url, opts) });
        return (await client.request({ method: 'eth_getTransactionByHash', params: [hash] })) ? 'yes' : 'no';
      } catch {
        return 'unsure';
      }
    }),
  );
  if (answers.includes('yes')) return 'somewhere';
  return answers.every((a) => a === 'no') ? 'nowhere' : 'unsure';
}

/** Did `from` send exactly `amount` of `asset` to `to` in these transfers? */
export function sawTransfer(transfers: readonly BalanceChange[], asset: string, from: string, to: string, amount: bigint): boolean {
  const a = asset.toLowerCase();
  const f = from.toLowerCase();
  const t = to.toLowerCase();
  const debits = transfers.filter((c) => c.asset === a && c.address === f && BigInt(c.delta) === -amount);
  const credits = transfers.filter((c) => c.asset === a && c.address === t && BigInt(c.delta) === amount);
  return debits.length > 0 && credits.length > 0;
}

export function describeTransfers(network: PaymentNetwork, transfers: readonly BalanceChange[], label: (address: string) => string): string[] {
  return transfers
    .filter((c) => BigInt(c.delta) < 0n)
    .map((c) => {
      const credit = transfers.find((x) => x.asset === c.asset && BigInt(x.delta) === -BigInt(c.delta) && x.address !== c.address);
      const asset = c.asset === network.usdc.address.toLowerCase() ? 'USDC' : c.asset;
      return `${label(c.address)} → ${credit ? label(credit.address) : '?'}: ${fromAtomic(-BigInt(c.delta), c.decimals)} ${asset}`;
    });
}
