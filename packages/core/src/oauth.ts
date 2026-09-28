/*
 * ONE-CLICK SIGN-IN, THROUGH A RELAY.
 *
 * A desktop app cannot keep an OAuth client secret: anything shipped in it
 * can be read out of it. So the secret lives on a small relay (lobstack.ai),
 * and the app never sees it. The flow:
 *
 *   1. The app makes a random CLAIM and keeps it. It opens the browser at the
 *      relay's start page with only the claim's SHA-256 -- never the claim.
 *   2. The start page shows a short confirmation code derived from that hash;
 *      the app shows the same code. A person who was sent someone else's
 *      start link sees a code their app is not showing.
 *   3. The provider redirects to the relay, which exchanges the code with its
 *      secret and holds the token, encrypted, under the claim's hash.
 *   4. The app polls with the CLAIM. The relay hashes it, hands the token over
 *      once, and deletes it. Knowing the hash (it was in a URL) is not enough.
 *
 * The code derivation below is copied verbatim into the relay; a test on
 * each side pins the same vector.
 */

export const OAUTH_PROVIDERS = ['github', 'slack', 'notion', 'linear'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export function isOAuthProvider(kind: string): kind is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(kind);
}

/* No 0/O, 1/I/L, 5/S, U: the code is read off one screen and compared with another. */
const ALPHABET = '2346789ABCDEFGHJKMNPQRTVWXYZ';

/** "K7F-2QD" from a hex SHA-256: six characters, grouped for reading aloud. */
export function oauthConfirmCode(claimHashHex: string): string {
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    const byte = parseInt(claimHashHex.slice(i * 2, i * 2 + 2), 16) || 0;
    out += ALPHABET[byte % ALPHABET.length];
  }
  return `${out.slice(0, 3)}-${out.slice(3)}`;
}

/** What the relay hands back once, per provider's fields. */
export interface RelayToken {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  /** Slack: the workspace the bot token belongs to. */
  team_id?: string;
  team_name?: string;
  /** Notion: the workspace the integration was added to. */
  workspace_name?: string;
}

export type RelayPoll =
  | { status: 'pending' }
  | { status: 'ready'; token: RelayToken }
  | { status: 'error'; error: string }
  | { status: 'expired' };
