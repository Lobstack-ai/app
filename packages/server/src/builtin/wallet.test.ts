import { describe, expect, it } from 'vitest';
import { EVM_CHAINS } from './evm.js';
import { callTool, toolsFor } from './server.js';
import type { FetchLike, HttpOptions } from './tool.js';
import { parseWatchedAddresses, walletSecretProblem } from './wallet.js';

/*
 * The wallet tools against a fake network: every request is answered from a
 * table here, so nothing leaves the machine, and each failure an RPC endpoint
 * can produce is produced on purpose.
 */

const EVM = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const SOL = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const word = (n: bigint): string => `0x${n.toString(16).padStart(64, '0')}`;

type Handler = (url: string, body: { method: string; params: unknown[] }) => Response | Promise<Response>;

function fakeHttp(handler: Handler): HttpOptions & { calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { method: string; params: unknown[] };
    calls.push(`${new URL(input).host} ${body.method}`);
    return handler(input, body);
  };
  return { fetch, timeoutMs: 1000, calls };
}

const rpc = (result: unknown): Response => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });

describe('the watched-addresses field', () => {
  it('splits on commas, spaces and new lines, checks each, and drops repeats', () => {
    expect(parseWatchedAddresses(`${EVM}\n${EVM.toLowerCase()}, `, 'evm')).toEqual({ ok: true, addresses: [EVM] });
    expect(parseWatchedAddresses(SOL, 'solana')).toEqual({ ok: true, addresses: [SOL] });
  });

  it('refuses an empty field, too many addresses, and anything that is not one', () => {
    expect(parseWatchedAddresses('  ', 'evm').ok).toBe(false);
    const many = Array.from({ length: 11 }, (_, i) => `0x${i.toString(16).padStart(40, '0')}`).join(',');
    const out = parseWatchedAddresses(many, 'evm');
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/At most 10/);
    expect(parseWatchedAddresses(`${EVM}, nope`, 'evm').ok).toBe(false);
  });
});

describe('a wallet secret pasted where an address goes', () => {
  it('is named for what it is: a phrase, an EVM key or a Solana key', () => {
    const phrase = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
    expect(walletSecretProblem(phrase)).toMatch(/recovery phrase/);
    expect(walletSecretProblem(`${phrase} ${phrase}`)).toMatch(/recovery phrase/);
    expect(walletSecretProblem(`0x${'ab'.repeat(32)}`)).toMatch(/private key/);
    expect(walletSecretProblem('ab'.repeat(32))).toMatch(/private key/);
    expect(walletSecretProblem('5'.repeat(88))).toMatch(/Solana private key/);
    expect(walletSecretProblem(`[${Array.from({ length: 64 }, (_, i) => i).join(',')}]`)).toMatch(/Solana private key/);
  });

  it('leaves addresses alone', () => {
    expect(walletSecretProblem(EVM)).toBeNull();
    expect(walletSecretProblem(`${EVM}, ${SOL}`)).toBeNull();
    expect(walletSecretProblem('')).toBeNull();
    expect(walletSecretProblem('my main wallet')).toBeNull();
  });
});

describe('EVM wallet tools', () => {
  const env = { LOBSTACK_WALLET_ADDRESSES: EVM, LOBSTACK_WALLET_LABEL: 'MetaMask' };

  it('are all read-only', () => {
    const tools = toolsFor('evm-wallet', env, fakeHttp(() => rpc('0x0')));
    expect(tools.map((t) => [t.name, t.readOnly])).toEqual([
      ['list_addresses', true],
      ['get_balances', true],
    ]);
  });

  it('reads native and token balances on every chain', async () => {
    const http = fakeHttp((_url, body) => {
      if (body.method === 'eth_getBalance') return rpc('0xde0b6b3a7640000'); // 1.0
      if (body.method === 'eth_call') return rpc(word(12_345_600n)); // 12.3456
      return rpc(null);
    });
    const out = await callTool(toolsFor('evm-wallet', env, http), 'get_balances', {});
    expect(out.isError).toBeUndefined();
    const parsed = JSON.parse(out.content[0]!.text) as { results: Array<{ address: string; chains: Array<Record<string, unknown>> }> };
    expect(parsed.results[0]!.address).toBe(EVM);
    const chains = parsed.results[0]!.chains;
    expect(chains.map((c) => c.chain)).toEqual(EVM_CHAINS.map((c) => c.name));
    expect(chains[0]).toEqual({
      chain: 'Ethereum',
      native: { symbol: 'ETH', amount: '1' },
      tokens: [
        { symbol: 'USDC', contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', amount: '12.3456' },
        { symbol: 'USDT', contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7', amount: '12.3456' },
      ],
    });
    expect(chains.find((c) => c.chain === 'Polygon PoS')?.native).toEqual({ symbol: 'POL', amount: '1' });
    // balanceOf goes to the token contract, never anything that could send.
    expect(http.calls.every((c) => / (eth_getBalance|eth_call)$/.test(c))).toBe(true);
  });

  it('falls back to the second endpoint, and reports a chain it could not read without failing the rest', async () => {
    const http = fakeHttp((url, body) => {
      const host = new URL(url).host;
      if (host === 'ethereum-rpc.publicnode.com') return new Response('slow down', { status: 429 });
      if (host === 'eth.drpc.org') return rpc(body.method === 'eth_getBalance' ? '0x1' : word(0n));
      if (host === 'mainnet.base.org') return new Response('<html>cdn</html>', { status: 200 });
      if (host === 'base-rpc.publicnode.com') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32005, message: 'limit exceeded' } }));
      }
      return rpc(body.method === 'eth_getBalance' ? '0x0' : word(0n));
    });
    const out = await callTool(toolsFor('evm-wallet', env, http), 'get_balances', { chains: ['ethereum', 'base'] });
    const chains = (JSON.parse(out.content[0]!.text) as { results: Array<{ chains: Array<Record<string, unknown>> }> }).results[0]!
      .chains;
    expect(chains[0]).toMatchObject({ chain: 'Ethereum', native: { amount: '0.000000000000000001' } });
    expect(chains[1]).toEqual({
      chain: 'Base',
      error: expect.stringMatching(/mainnet\.base\.org: the answer was not JSON; base-rpc\.publicnode\.com: limit exceeded/),
    });
  });

  it('turns a network failure into a sentence, not a crash', async () => {
    const http = fakeHttp(() => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    });
    const out = await callTool(toolsFor('evm-wallet', env, http), 'get_balances', { chains: ['optimism'] });
    expect(out.isError).toBeUndefined();
    expect(out.content[0]!.text).toMatch(/could not read it just now \(mainnet\.optimism\.io: the host name did not resolve/);
  });

  it('answers only about the addresses it watches', async () => {
    const tools = toolsFor('evm-wallet', env, fakeHttp(() => rpc('0x0')));
    const other = await callTool(tools, 'get_balances', { address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' });
    expect(other.isError).toBe(true);
    expect(other.content[0]!.text).toMatch(/not one of the addresses this connector watches/);
    const bad = await callTool(tools, 'get_balances', { chains: ['solana'] });
    expect(bad).toMatchObject({ isError: true });
    expect(bad.content[0]!.text).toMatch(/Unknown chain solana/);
  });

  it('refuses to start without a valid address', () => {
    expect(() => toolsFor('evm-wallet', {})).toThrow(/at least one address/i);
    expect(() => toolsFor('evm-wallet', { LOBSTACK_WALLET_ADDRESSES: 'hello' })).toThrow(/not an address/);
  });
});

describe('Solana wallet tools', () => {
  const env = { LOBSTACK_WALLET_ADDRESSES: SOL, LOBSTACK_WALLET_LABEL: 'Phantom' };

  it('are all read-only', () => {
    const tools = toolsFor('solana-wallet', env, fakeHttp(() => rpc(null)));
    expect(tools.every((t) => t.readOnly)).toBe(true);
    expect(tools.map((t) => t.name)).toEqual(['list_addresses', 'get_balances', 'get_recent_transactions']);
  });

  it('reads SOL, both token programs and recent signatures', async () => {
    const http = fakeHttp((_url, body) => {
      if (body.method === 'getBalance') return rpc({ context: { slot: 1 }, value: 1_250_000_000 });
      if (body.method === 'getTokenAccountsByOwner') {
        const program = (body.params[1] as { programId: string }).programId;
        const mint = program.startsWith('Tokenkeg') ? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' : 'Mint2022zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';
        return rpc({
          context: { slot: 1 },
          value: [{ account: { data: { parsed: { info: { mint, tokenAmount: { amount: '5000000', decimals: 6 } } } } } }],
        });
      }
      if (body.method === 'getSignaturesForAddress') {
        expect(body.params[1]).toMatchObject({ limit: 2 });
        return rpc([{ signature: 'sig1', err: null, blockTime: 1_790_000_000 }]);
      }
      return rpc(null);
    });
    const tools = toolsFor('solana-wallet', env, http);
    const balances = JSON.parse((await callTool(tools, 'get_balances', {})).content[0]!.text) as { results: unknown[] };
    expect(balances.results[0]).toEqual({
      address: SOL,
      sol: '1.25',
      tokens: [
        { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', amount: '5', decimals: 6 },
        { mint: 'Mint2022zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', symbol: null, amount: '5', decimals: 6 },
      ],
    });
    const recent = JSON.parse((await callTool(tools, 'get_recent_transactions', { limit: 2 })).content[0]!.text) as {
      results: Array<{ transactions: Array<{ signature: string; explorer: string }> }>;
    };
    expect(recent.results[0]!.transactions[0]).toMatchObject({ signature: 'sig1', explorer: 'https://explorer.solana.com/tx/sig1' });
  });

  it('reports an RPC failure per address, cleanly', async () => {
    const http = fakeHttp(() => new Response('bad gateway', { status: 502 }));
    const out = await callTool(toolsFor('solana-wallet', env, http), 'get_balances', {});
    expect(out.isError).toBeUndefined();
    expect(out.content[0]!.text).toMatch(/api\.mainnet-beta\.solana\.com: HTTP 502; solana-rpc\.publicnode\.com: HTTP 502/);
  });
});
