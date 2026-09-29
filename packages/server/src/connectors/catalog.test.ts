import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONNECTOR_CATEGORIES, RELAY_PROVIDER_FOR_KIND } from '@harness/core';
import { CONNECTOR_CATALOG, catalogEntry, offeredCatalog } from './catalog.js';
import { CREDENTIAL_CHECKED_KINDS, HANDSHAKE_CHECKED_KINDS } from './check.js';
import { connectorSpec, recipeKinds, validateConnectorConfig } from './manager.js';
import { MCP_OAUTH_KEY, readStoredOAuth, writeStoredOAuth, type StoredOAuth } from './mcpAuth.js';
import { fieldsForToken } from './signIn.js';

/*
 * The catalogue is now a library: a shelf, a way in, three things to ask, and
 * whether it can be added today. These pin the shape, so the site's generated
 * copy (scripts/export-catalogs.mjs) never has to guess at a missing field.
 */

const CATEGORY_IDS = CONNECTOR_CATEGORIES.map((c) => c.id);

/** Kinds with no vendor to borrow a mark from: they keep a drawn glyph. */
const NO_BRAND = new Set(['filesystem', 'browser', 'http-mcp', 'stdio-mcp', 'monday']);

describe('the connector library', () => {
  it('gives every entry a shelf, a way in, three examples and a status', () => {
    for (const e of CONNECTOR_CATALOG) {
      expect(CATEGORY_IDS, e.kind).toContain(e.category);
      expect(['signin', 'token', 'local', 'none'], e.kind).toContain(e.auth);
      expect(['available', 'requested'], e.kind).toContain(e.status);
      expect(e.examples, e.kind).toHaveLength(3);
      for (const ex of e.examples) expect(ex.length, `${e.kind}: ${ex}`).toBeLessThanOrEqual(80);
    }
  });

  it('says what is pending on everything that cannot be added yet, and nowhere else', () => {
    for (const e of CONNECTOR_CATALOG) {
      if (e.status === 'requested') expect(e.pendingNote, e.kind).toMatch(/\w/);
      else expect(e.pendingNote, e.kind).toBeUndefined();
    }
  });

  it('has a recipe for every kind, and every kind is unique', () => {
    const kinds = CONNECTOR_CATALOG.map((e) => e.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const k of kinds) expect(recipeKinds(), k).toContain(k);
  });

  it('gives every hosted sign-in its https address', () => {
    for (const e of CONNECTOR_CATALOG.filter((x) => x.auth === 'signin')) {
      expect(e.transport, e.kind).toBe('http');
      expect(e.url, e.kind).toMatch(/^https:\/\//);
    }
    expect(catalogEntry('figma-desktop')?.url).toBe('http://127.0.0.1:3845/mcp');
  });

  it('can check every kind it offers: a service read, a server read, or the authenticated handshake', () => {
    for (const e of offeredCatalog()) {
      if (e.auth === 'local' || e.auth === 'none') continue;
      const checked =
        CREDENTIAL_CHECKED_KINDS.includes(e.kind) || HANDSHAKE_CHECKED_KINDS.includes(e.kind);
      expect(checked, e.kind).toBe(true);
    }
  });

  it('draws every branded kind with its vendor’s own mark', async () => {
    // The UI's generated file, loaded by path: it is another package's source, not a dependency.
    const file = fileURLToPath(new URL('../../../ui/src/components/brandMarks.ts', import.meta.url));
    const { BRAND_MARKS, brandMark } = (await import(/* @vite-ignore */ file)) as {
      BRAND_MARKS: Record<string, unknown>;
      brandMark: (kind: string) => unknown;
    };
    for (const e of offeredCatalog()) {
      if (NO_BRAND.has(e.kind)) continue;
      expect(brandMark(e.kind), e.kind).toBeDefined();
    }
    // A replacement is the same brand as what it replaced.
    expect(brandMark('linear-hosted')).toBe(BRAND_MARKS.linear);
    expect(brandMark('figma-desktop')).toBe(BRAND_MARKS.figma);
  });

  it('keeps the replaced local packages for old rows, and offers only their hosted replacements', () => {
    // Built-in kinds are legacy too, but were replaced by nothing: see below.
    const legacy = CONNECTOR_CATALOG.filter((e) => e.legacy && !e.builtIn).map((e) => e.kind);
    expect(legacy.sort()).toEqual(['airtable', 'linear', 'notion', 'sentry', 'stripe', 'supabase']);
    const offered = offeredCatalog().map((e) => e.kind);
    for (const k of legacy) {
      expect(offered).not.toContain(k);
      expect(offered).toContain(`${k}-hosted`);
      // Still a working recipe for a stored row.
      expect(recipeKinds()).toContain(k);
    }
  });

  it('retires the Browser: built into every bot, never offered, still runs an old row', () => {
    const browser = catalogEntry('browser');
    expect(browser).toMatchObject({ legacy: true, builtIn: true });
    expect(offeredCatalog().map((e) => e.kind)).not.toContain('browser');
    expect(recipeKinds()).toContain('browser');
    // Nothing else is built in; a new one should be a decision, not an accident.
    expect(CONNECTOR_CATALOG.filter((e) => e.builtIn).map((e) => e.kind)).toEqual(['browser']);
  });

  it('maps every relay sign-in to a kind that exists', () => {
    for (const [kind, provider] of Object.entries(RELAY_PROVIDER_FOR_KIND)) {
      expect(catalogEntry(kind), `${kind} (${provider})`).toBeDefined();
    }
    // The Google three share one provider; the retired Drive kind is not one of them.
    expect(RELAY_PROVIDER_FOR_KIND['gmail']).toBe('google');
    expect(RELAY_PROVIDER_FOR_KIND['google']).toBeUndefined();
  });
});

describe('hosted recipes', () => {
  const signedIn = (token = 'at_example_token_value'): Record<string, string> => ({
    [MCP_OAUTH_KEY]: writeStoredOAuth({
      v: 1,
      via: 'mcp',
      serverUrl: 'https://mcp.linear.app/mcp',
      tokens: { access_token: token, token_type: 'Bearer' },
      expiresAt: Date.now() + 3_600_000,
    }),
  });

  it('refuses a row that is not signed in, with the sentence to fix it', () => {
    expect(validateConnectorConfig('linear-hosted', {}, {})).toBe('Not signed in to Linear yet. Press Sign in.');
    expect(connectorSpec('linear-hosted', {}, {})).toBeNull();
  });

  it('refuses an expired sign-in', () => {
    const expired: StoredOAuth = {
      v: 1,
      via: 'relay',
      tokens: { access_token: 'x', token_type: 'Bearer' },
      expiresAt: Date.now() - 1,
    };
    expect(validateConnectorConfig('gmail', {}, { [MCP_OAUTH_KEY]: writeStoredOAuth(expired) })).toMatch(
      /has expired\. Press Sign in again/,
    );
  });

  it('sends the sign-in as a bearer header, never in the URL', () => {
    const spec = connectorSpec('notion-hosted', {}, signedIn('at_notion'));
    expect(spec).toMatchObject({
      transport: 'http',
      url: 'https://mcp.notion.com/mcp',
      headers: { Authorization: 'Bearer at_notion' },
    });
    expect(spec?.url).not.toContain('at_notion');
  });

  it('prefers a pasted token where the service issues one', () => {
    const spec = connectorSpec('stripe-hosted', {}, { ...signedIn('at_oauth'), token: 'rk_live_pasted' });
    expect(spec?.headers).toEqual({ Authorization: 'Bearer rk_live_pasted' });
    // And a pasted token alone is enough.
    expect(validateConnectorConfig('airtable-hosted', {}, { token: 'patXYZ' })).toBeNull();
  });

  it('scopes Supabase to one project, read-only unless somebody said yes', () => {
    expect(validateConnectorConfig('supabase-hosted', {}, signedIn())).toMatch(/project ref is required/);
    const ro = connectorSpec('supabase-hosted', { projectRef: 'abcdefghijklmnopqrst' }, signedIn());
    expect(new URL(ro!.url!).searchParams.get('project_ref')).toBe('abcdefghijklmnopqrst');
    expect(new URL(ro!.url!).searchParams.get('read_only')).toBe('true');
    const rw = connectorSpec('supabase-hosted', { projectRef: 'abcdefghijklmnopqrst', writes: 'yes' }, signedIn());
    expect(new URL(rw!.url!).searchParams.has('read_only')).toBe(false);
  });

  it('runs Figma’s desktop server with nothing to sign in to', () => {
    expect(connectorSpec('figma-desktop', {}, {})).toEqual({
      name: 'figma-desktop',
      transport: 'http',
      url: 'http://127.0.0.1:3845/mcp',
      headers: {},
    });
  });

  it('runs Brave Search with its key in the environment, never in argv', () => {
    const spec = connectorSpec('brave-search', {}, { apiKey: 'BSAsecret' });
    expect(spec?.env).toEqual({ BRAVE_API_KEY: 'BSAsecret' });
    expect(spec?.args).toEqual(['-y', '@brave/brave-search-mcp-server']);
    expect(JSON.stringify(spec?.args)).not.toContain('BSAsecret');
  });
});

describe('relay tokens for Google and Canva', () => {
  it('become a stored sign-in the hosted recipe sends as a bearer header', async () => {
    const fields = await fieldsForToken('google', {
      access_token: 'ya29.token',
      refresh_token: '1//refresh',
      expires_in: 3599,
      scope: 'https://www.googleapis.com/auth/gmail.modify',
    });
    expect(fields.config).toEqual({});
    const stored = readStoredOAuth(fields.secrets);
    expect(stored).toMatchObject({ via: 'relay', tokens: { access_token: 'ya29.token', refresh_token: '1//refresh' } });
    expect(stored?.expiresAt).toBeGreaterThan(Date.now());
    const spec = connectorSpec('gmail', {}, fields.secrets);
    expect(spec).toMatchObject({
      url: 'https://gmailmcp.googleapis.com/mcp/v1',
      headers: { Authorization: 'Bearer ya29.token' },
    });

    const canva = await fieldsForToken('canva', { access_token: 'canva_token' });
    expect(connectorSpec('canva', {}, canva.secrets)?.headers).toEqual({ Authorization: 'Bearer canva_token' });
  });
});
