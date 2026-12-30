/**
 * @harness/core is daemon-side code, and its id helper imports `node:crypto`.
 * The UI has no @types/node (it is a browser bundle and should not inherit
 * Node's globals), so the one builtin core touches is declared here. Vite
 * points the same specifier at src/lib/node-crypto-shim.ts at build time.
 */
declare module 'node:crypto' {
  export function randomUUID(): string;
}
