import {
  EVM_CHAINS,
  balanceOfCallData,
  formatUnits,
  parseEvmAddress,
  parseHexUint,
  type EvmChain,
} from './evm.js';
import { jsonRpc } from './rpc.js';
import {
  SOLANA_RPC,
  TOKEN_PROGRAMS,
  formatSol,
  parseLamports,
  parseSignatures,
  parseSolanaAddress,
  parseTokenAccounts,
  type TokenHolding,
} from './solana.js';
import { ToolError, intArg, str, type BuiltinTool, type HttpOptions } from './tool.js';

/*
 * WATCH A WALLET. NOTHING ELSE.
 *
 * The MetaMask, Coinbase Wallet and Phantom connectors are this: the public
 * addresses a person typed in, and reads of what is at them over public
 * JSON-RPC. There is no key, no seed phrase, no signature and no transaction
 * anywhere in it -- not behind a flag, not in a later version of this file.
 * Every tool is read-only (so no approval is needed and a scheduled run can
 * use it), and a tool only answers about an address the person listed.
 *
 * A bot that can sign is a different product with a different risk (see
 * connectors-research: "the wallet line"), and it is not this one.
 */

export const MAX_WATCHED_ADDRESSES = 10;
export const MAX_TOKENS_SHOWN = 50;

export type WalletChain = 'evm' | 'solana';

/** The addresses field as typed: commas, spaces or new lines between them. */
export function splitAddresses(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((a) => a.trim())
    .filter(Boolean);
}

/**
 * Is this text a wallet SECRET rather than an address? A recovery phrase
 * (twelve or more plain words), an EVM private key (64 hex characters), a
 * Solana secret key (about 88 base58 characters, or the 64-number array a
 * keypair file holds). Returns the sentence to show, or null.
 *
 * Checked before anything is stored, anywhere in a wallet connector's
 * settings, so a phrase pasted into the wrong box is refused rather than
 * saved to the workspace database next to the address it was meant to be.
 */
export function walletSecretProblem(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const words = trimmed.split(/[\s,]+/).filter(Boolean);
  if (words.length >= 12 && words.every((w) => /^[a-z]{3,8}$/.test(w))) {
    return 'That looks like a recovery phrase. Never share it with anyone, Lobstack included: paste only public addresses.';
  }
  if (words.some((w) => /^(0x)?[0-9a-fA-F]{64}$/.test(w))) {
    return 'That looks like a private key. Never share it with anyone, Lobstack included: paste only public addresses.';
  }
  if (words.some((w) => /^[1-9A-HJ-NP-Za-km-z]{85,90}$/.test(w)) || /^\[\s*(\d{1,3}\s*,\s*){63}\d{1,3}\s*\]$/.test(trimmed)) {
    return 'That looks like a Solana private key. Never share it with anyone, Lobstack included: paste only public addresses.';
  }
  return null;
}

/**
 * Check the whole field. Returns the addresses in canonical form, or the first
 * problem as a sentence for the form.
 */
export function parseWatchedAddresses(
  text: string,
  chain: WalletChain,
): { ok: true; addresses: string[] } | { ok: false; reason: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, reason: chain === 'evm' ? 'Add at least one address (0x…).' : 'Add at least one Solana address.' };
  }
  // A secret pasted by mistake is named before anything else.
  const secret = walletSecretProblem(trimmed);
  if (secret) return { ok: false, reason: secret };
  const parts = splitAddresses(trimmed);
  if (parts.length > MAX_WATCHED_ADDRESSES) {
    return { ok: false, reason: `At most ${MAX_WATCHED_ADDRESSES} addresses per connector.` };
  }
  const out: string[] = [];
  for (const part of parts) {
    const parsed = chain === 'evm' ? parseEvmAddress(part) : parseSolanaAddress(part);
    if (!parsed.ok) return parsed;
    if (!out.includes(parsed.address)) out.push(parsed.address);
  }
  return { ok: true, addresses: out };
}

/** Which of the watched addresses a call is about: the one named, or all of them. */
function pick(watched: readonly string[], requested: unknown, chain: WalletChain): string[] {
  const asked = str(requested);
  if (!asked) return [...watched];
  const parsed = chain === 'evm' ? parseEvmAddress(asked) : parseSolanaAddress(asked);
  if (!parsed.ok) throw new ToolError(parsed.reason);
  const match = watched.find((w) => (chain === 'evm' ? w.toLowerCase() === parsed.address.toLowerCase() : w === parsed.address));
  if (!match) {
    throw new ToolError(
      `${asked} is not one of the addresses this connector watches (${watched.join(', ')}). ` +
        'Add it to the connector first.',
    );
  }
  return [match];
}

const ADDRESS_ARG = {
  type: 'string',
  description: 'One of the watched addresses. Leave out for all of them.',
};

function listTool(label: string, watched: readonly string[], chains: string): BuiltinTool {
  return {
    name: 'list_addresses',
    description: `The ${label} addresses this connector watches, and the chains it reads. Read-only.`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    readOnly: true,
    run: async () => JSON.stringify({ wallet: label, addresses: watched, chains, readOnly: true }, null, 2),
  };
}

/* ------------------------------------------------------------------ */
/* EVM                                                                 */
/* ------------------------------------------------------------------ */

export interface ChainBalance {
  chain: string;
  native?: { symbol: string; amount: string };
  tokens?: Array<{ symbol: string; contract: string; amount: string }>;
  error?: string;
}

/** Everything one address holds on one chain that this connector reads. Never throws. */
export async function evmChainBalance(chain: EvmChain, address: string, http: HttpOptions): Promise<ChainBalance> {
  try {
    const [native, ...tokens] = await Promise.all([
      jsonRpc(chain.rpc, 'eth_getBalance', [address, 'latest'], http).then(parseHexUint),
      ...chain.tokens.map((t) =>
        jsonRpc(chain.rpc, 'eth_call', [{ to: t.address, data: balanceOfCallData(address) }, 'latest'], http).then(parseHexUint),
      ),
    ]);
    return {
      chain: chain.name,
      native: { symbol: chain.native, amount: formatUnits(native!, 18) },
      tokens: chain.tokens.map((t, i) => ({ symbol: t.symbol, contract: t.address, amount: formatUnits(tokens[i]!, t.decimals) })),
    };
  } catch (err) {
    return { chain: chain.name, error: `could not read it just now (${err instanceof Error ? err.message : String(err)})` };
  }
}

export function evmWalletTools(opts: { label: string; addresses: readonly string[]; http: HttpOptions }): BuiltinTool[] {
  const { label, addresses, http } = opts;
  const chainIds = EVM_CHAINS.map((c) => c.id);
  return [
    listTool(label, addresses, EVM_CHAINS.map((c) => c.name).join(', ')),
    {
      name: 'get_balances',
      description:
        `Balances at the watched ${label} addresses: the native coin and USDC/USDT on ` +
        `${EVM_CHAINS.map((c) => c.name).join(', ')}, read from public nodes. Read-only; it cannot move anything. ` +
        'Other tokens and NFTs are not included.',
      inputSchema: {
        type: 'object',
        properties: {
          address: ADDRESS_ARG,
          chains: {
            type: 'array',
            items: { type: 'string', enum: chainIds },
            description: 'Only these chains. Leave out for all of them.',
          },
        },
        additionalProperties: false,
      },
      readOnly: true,
      run: async (args) => {
        const targets = pick(addresses, args.address, 'evm');
        const wanted = Array.isArray(args.chains) && args.chains.length ? args.chains.map(String) : chainIds;
        const unknown = wanted.filter((c) => !chainIds.includes(c as EvmChain['id']));
        if (unknown.length) throw new ToolError(`Unknown chain ${unknown.join(', ')}. Use ${chainIds.join(', ')}.`);
        const chains = EVM_CHAINS.filter((c) => wanted.includes(c.id));
        const results = [];
        // One address at a time, its chains together: gentle on public endpoints.
        for (const address of targets) {
          results.push({ address, chains: await Promise.all(chains.map((c) => evmChainBalance(c, address, http))) });
        }
        return JSON.stringify({ wallet: label, results }, null, 2);
      },
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Solana                                                              */
/* ------------------------------------------------------------------ */

export async function solanaHoldings(
  address: string,
  http: HttpOptions,
): Promise<{ address: string; sol?: string; tokens?: TokenHolding[]; moreTokens?: number; error?: string }> {
  try {
    const [lamports, ...accounts] = await Promise.all([
      jsonRpc(SOLANA_RPC, 'getBalance', [address, { commitment: 'confirmed' }], http).then(parseLamports),
      ...TOKEN_PROGRAMS.map((programId) =>
        jsonRpc(SOLANA_RPC, 'getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }], http).then(
          parseTokenAccounts,
        ),
      ),
    ]);
    const tokens = (accounts as TokenHolding[][]).flat();
    // Named tokens sort first; an address holding thousands of airdrops should not flood the answer.
    return {
      address,
      sol: formatSol(lamports as bigint),
      tokens: tokens.slice(0, MAX_TOKENS_SHOWN),
      ...(tokens.length > MAX_TOKENS_SHOWN ? { moreTokens: tokens.length - MAX_TOKENS_SHOWN } : {}),
    };
  } catch (err) {
    return { address, error: `could not read it just now (${err instanceof Error ? err.message : String(err)})` };
  }
}

export function solanaWalletTools(opts: { label: string; addresses: readonly string[]; http: HttpOptions }): BuiltinTool[] {
  const { label, addresses, http } = opts;
  return [
    listTool(label, addresses, 'Solana'),
    {
      name: 'get_balances',
      description:
        `SOL and token balances at the watched ${label} addresses, read from public Solana nodes. ` +
        'USDC and USDT are named; other tokens are shown by their mint address. Read-only; it cannot move anything.',
      inputSchema: { type: 'object', properties: { address: ADDRESS_ARG }, additionalProperties: false },
      readOnly: true,
      run: async (args) => {
        const results = [];
        for (const address of pick(addresses, args.address, 'solana')) results.push(await solanaHoldings(address, http));
        return JSON.stringify({ wallet: label, results }, null, 2);
      },
    },
    {
      name: 'get_recent_transactions',
      description:
        `The most recent transaction signatures for a watched ${label} address, newest first, with time and ` +
        'whether each succeeded. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          address: ADDRESS_ARG,
          limit: { type: 'integer', minimum: 1, maximum: 25, description: 'How many, 1 to 25. Default 10.' },
        },
        additionalProperties: false,
      },
      readOnly: true,
      run: async (args) => {
        const limit = intArg(args.limit, 10, 1, 25);
        const results = [];
        for (const address of pick(addresses, args.address, 'solana')) {
          try {
            const raw = await jsonRpc(SOLANA_RPC, 'getSignaturesForAddress', [address, { limit, commitment: 'confirmed' }], http);
            results.push({
              address,
              transactions: parseSignatures(raw).map((t) => ({ ...t, explorer: `https://explorer.solana.com/tx/${t.signature}` })),
            });
          } catch (err) {
            results.push({ address, error: `could not read it just now (${err instanceof Error ? err.message : String(err)})` });
          }
        }
        return JSON.stringify({ wallet: label, results }, null, 2);
      },
    },
  ];
}
