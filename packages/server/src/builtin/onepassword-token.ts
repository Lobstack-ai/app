/*
 * The shape of a 1Password service account token, on its own so the daemon
 * can check one without importing builtin/onepassword.ts -- which would pull
 * the 1Password SDK and its WebAssembly core into daemon.mjs.
 */

/** `ops_` and a long base64 tail. */
export function isServiceAccountToken(token: string): boolean {
  return /^ops_[A-Za-z0-9+/=_-]{40,}$/.test(token.trim());
}
