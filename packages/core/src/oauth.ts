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

export const OAUTH_PROVIDERS = [
  'github',
  'slack',
  'notion',
  'linear',
  'google',
  'canva',
  'gmail',
  'google-calendar',
  'google-drive',
  'hubspot',
  'asana',
  'zoom',
  'gong',
  'meta-ads',
  'salesforce',
  'salesloft',
  'hootsuite',
  'x',
  'dropbox',
  'quickbooks',
  'facebook-pages',
  'instagram',
  'ebay',
] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export function isOAuthProvider(kind: string): kind is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(kind);
}

/*
 * WHICH RELAY PROVIDER SIGNS A CONNECTOR KIND IN.
 *
 * These used to be the same word -- the provider `github` made a `github`
 * connector -- and for the first four they still are. Google broke the
 * pattern: one Google sign-in, three MCP servers (Gmail, Calendar, Drive),
 * each its own connector kind. And the kind `google` is taken, by the retired
 * Drive recipe that exists only to explain itself to old rows.
 *
 * So the relay is asked by PROVIDER and the result is saved by KIND, and this
 * table is the only place the two meet. Google and Canva are listed here and
 * still invisible: a button appears only when the relay's
 * `/api/oauth/providers` says it has an app for that provider.
 */
export const RELAY_PROVIDER_FOR_KIND: Readonly<Record<string, OAuthProvider>> = {
  github: 'github',
  slack: 'slack',
  notion: 'notion',
  linear: 'linear',
  canva: 'canva',
  // Google's three each ask for their own access only (`google` asked for all three at once; no build offers it now).
  gmail: 'gmail',
  'google-calendar': 'google-calendar',
  'google-drive': 'google-drive',
  hubspot: 'hubspot',
  asana: 'asana',
  zoom: 'zoom',
  gong: 'gong',
  'meta-ads': 'meta-ads',
  salesforce: 'salesforce',
  salesloft: 'salesloft',
  hootsuite: 'hootsuite',
  x: 'x',
  dropbox: 'dropbox',
  // These have no server a new app may log in to, so ours calls their API with the log-in.
  quickbooks: 'quickbooks',
  'facebook-pages': 'facebook-pages',
  instagram: 'instagram',
  ebay: 'ebay',
};

/** The relay provider for a connector kind, or null when the relay has none. */
export function relayProviderFor(kind: string): OAuthProvider | null {
  return Object.prototype.hasOwnProperty.call(RELAY_PROVIDER_FOR_KIND, kind)
    ? (RELAY_PROVIDER_FOR_KIND[kind] ?? null)
    : null;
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
  /** QuickBooks: the company the person chose. */
  realm_id?: string;
  /** QuickBooks: it is a practice company. */
  sandbox?: boolean;
  /** Salesforce: the customer's own address, where its API answers. */
  instance_url?: string;
}

export type RelayPoll =
  | { status: 'pending' }
  | { status: 'ready'; token: RelayToken }
  | { status: 'error'; error: string }
  | { status: 'expired' };
