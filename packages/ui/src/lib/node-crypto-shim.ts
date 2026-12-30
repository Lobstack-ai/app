/**
 * Browser stand-in for `node:crypto`.
 *
 * @harness/core is written for the daemon, so its id helper imports
 * `node:crypto`. The UI does import values from core (`formatUsd`,
 * `usdToCredits`), and a bundler cannot tree-shake a bare module import away
 * before it resolves it. Rather than duplicate pricing in the client -- which
 * would put a second copy of the rate table in the product -- the one Node
 * builtin core touches is aliased here. Same function, same semantics.
 */
export function randomUUID(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // Non-secure fallback for insecure contexts; only ever used for local ids.
  const hex = (n: number): string =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

export default { randomUUID };
