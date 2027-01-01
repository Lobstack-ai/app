import { toolsFor } from '../builtin/server.js';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CONNECTOR_BLOCKER_LABELS,
  CONNECTOR_CATEGORIES,
  CONNECTOR_RISK_LABELS,
  CONNECTOR_USE_CASES,
  BOT_TEMPLATES,
  RELAY_PROVIDER_FOR_KIND,
  connectorUrl,
} from '@harness/core';
import { CONNECTOR_CATALOG, catalogEntry, movesMoney, offeredCatalog, publishesPublicly } from './catalog.js';
import { CREDENTIAL_CHECKED_KINDS, HANDSHAKE_CHECKED_KINDS, onePasswordHint } from './check.js';
import { ADYEN_READ_ONLY_TOOLS, ONEPASSWORD_READ_ONLY_TOOLS, connectorSpec, recipeKinds, validateConnectorConfig } from './manager.js';
import { MCP_OAUTH_KEY, readStoredOAuth, writeStoredOAuth, type StoredOAuth } from './mcpAuth.js';
import { fieldsForToken } from './signIn.js';

/*
 * The catalogue is now a library: a shelf, a way in, three things to ask, and
 * whether it can be added today. These pin the shape, so the site's generated
 * copy (scripts/export-catalogs.mjs) never has to guess at a missing field.
 */

const CATEGORY_IDS = CONNECTOR_CATEGORIES.map((c) => c.id);

/** Not anybody's product, so they keep a drawn glyph. The only ones: the Store shows no app without its company's own logo. */
const NO_BRAND = new Set(['filesystem', 'http-mcp', 'stdio-mcp']);

/** Nobody new can log in to these today, so they are kept for the day that changes and never shown. */
const SHUT = ['figma', 'pen-dev', 'read-ai', 'shopify', 'whatsapp', 'zoominfo'];

describe('the connector library', () => {
  it('asks nobody to make an app or fetch a client ID: a person logs in, and that’s all', () => {
    for (const e of offeredCatalog()) {
      const asked = JSON.stringify([e.fields, e.pendingNote]);
      expect(asked, e.kind).not.toMatch(/client[ _-]?(id|secret)|app (id|secret)|consumer key|redirect ur/i);
    }
  });

  it('shows a waiting app only once Lobstack has its own at that company, and never sends a person through another service', () => {
    const waiting = offeredCatalog().filter((e) => e.status === 'requested').map((e) => e.kind);
    // The relay can already log people in to these; the app shows each as soon as its key is in.
    const ready = ['asana', 'dropbox', 'gmail', 'gong', 'google-calendar', 'google-drive', 'hootsuite', 'hubspot', 'meta-ads', 'salesloft', 'x', 'zoom'];
    for (const k of ready) expect(catalogEntry(k)?.url, k).toMatch(/^https:/);
    // Their own servers let nobody new in, or don't exist: Lobstack's own server calls their API.
    const ours = ['ebay', 'facebook-pages', 'instagram', 'quickbooks', 'salesforce'];
    for (const k of ours) {
      const e = catalogEntry(k)!;
      expect(e, k).toMatchObject({ auth: 'signin', transport: 'stdio' });
      const offered = toolsFor(k, { LOBSTACK_LOGIN_TOKEN: 't', LOBSTACK_LOGIN_COMPANY: k === 'salesforce' ? 'https://acme.my.salesforce.com' : '123456' }).map((t) => t.name);
      expect(e.sampleTools, k).toEqual(offered);
    }
    for (const k of [...ready, ...ours]) expect(RELAY_PROVIDER_FOR_KIND[k], k).toBe(k);
    expect(waiting.filter((k) => !ready.includes(k)).sort()).toEqual(ours);
    expect(waiting.filter((k) => ready.includes(k)).sort()).toEqual(ready);
    for (const e of CONNECTOR_CATALOG.filter((x) => x.kind !== 'zapier' && x.kind !== 'make')) expect(`${e.blurb} ${e.pendingNote ?? ''}`, e.kind).not.toMatch(/Zapier/);
    for (const k of SHUT) expect(catalogEntry(k), k).toMatchObject({ legacy: true, status: 'requested' });
  });

  it('logs in to the ones that read who we are at an address, with nothing registered', () => {
    expect(CONNECTOR_CATALOG.filter((e) => e.clientDoc).map((e) => e.kind).sort()).toEqual(['vercel', 'zendesk']);
    for (const e of CONNECTOR_CATALOG.filter((x) => x.clientDoc)) expect(e, e.kind).toMatchObject({ auth: 'signin', transport: 'http', status: 'available' });
  });

  it('fills a company’s own address in as one name in a host, whatever was pasted', () => {
    const z = catalogEntry('zendesk');
    for (const typed of ['acme', 'ACME ', 'acme.zendesk.com', 'https://acme.zendesk.com/agent/home']) expect(connectorUrl(z, { subdomain: typed }), typed).toBe('https://acme.zendesk.com/mcp');
    for (const bad of ['', undefined, 'a b', 'evil@x', '-x', 'x:80', 'é']) expect(connectorUrl(z, { subdomain: bad }), String(bad)).toBeNull();
    expect(connectorUrl(catalogEntry('asana'), {})).toBe('https://mcp.asana.com/v2/mcp');
    expect(validateConnectorConfig('zendesk', {}, {})).toMatch(/Zendesk address/);
  });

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
    // The five ours calls itself have none (`ownApiRecipe`).
    for (const e of CONNECTOR_CATALOG.filter((x) => x.auth === 'signin' && !['quickbooks', 'ebay', 'facebook-pages', 'instagram', 'salesforce'].includes(x.kind))) {
      expect(e.transport, e.kind).toBe('http');
      expect(e.url, e.kind).toMatch(/^https:\/\//);
    }
    expect(catalogEntry('figma-desktop')?.url).toBe('http://127.0.0.1:3845/mcp');
  });

  it('sends only the servers that refuse a loopback redirect through the https hand-back', () => {
    const viaHttps = CONNECTOR_CATALOG.filter((e) => e.redirect === 'https');
    // A new one is a decision (probe it first: docs/connector-probe.md), not an accident.
    expect(viaHttps.map((e) => e.kind)).toEqual(['calendly']);
    for (const e of viaHttps) {
      expect(e, e.kind).toMatchObject({ auth: 'signin', transport: 'http', status: 'available' });
      expect(e.url, e.kind).toMatch(/^https:\/\//);
    }
  });

  it('can check every kind it offers: a service read, a server read, or the authenticated handshake', () => {
    for (const e of offeredCatalog()) {
      if (e.auth === 'local' || e.auth === 'none') continue;
      // Nothing to check until the vendor has a server: it cannot be added either.
      if (e.status === 'requested' && !e.url) continue;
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
    // An app with no logo to show goes on `legacy`, not in the Store. scripts/brand-svgs/README.md says where marks come from.
    expect(offeredCatalog().filter((e) => !brandMark(e.kind)).map((e) => e.kind).sort()).toEqual([...NO_BRAND]);
    // A replacement is the same brand as what it replaced.
    expect(brandMark('linear-hosted')).toBe(BRAND_MARKS.linear);
    expect(brandMark('figma-desktop')).toBe(BRAND_MARKS.figma);
    expect(brandMark('coinbase-cdp')).toBe(BRAND_MARKS.coinbase);
  });

  it('keeps the replaced local packages for old rows, and offers only their hosted replacements', () => {
    // Built-in kinds are legacy too, but were replaced by nothing: see below.
    // 1Password's desktop-app kind was replaced by its service-account kind; tested on its own below. ZoomInfo is hidden for want of a logo.
    const legacy = CONNECTOR_CATALOG.filter((e) => e.legacy && !e.builtIn && !['1password', ...SHUT].includes(e.kind)).map((e) => e.kind);
    expect(legacy.sort()).toEqual(['airtable', 'alchemy', 'gitlab', 'linear', 'notion', 'sentry', 'stripe', 'supabase']);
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
    // Each of Google's three asks for its own access; the retired Drive kind has no log-in.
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
    expect(validateConnectorConfig('linear-hosted', {}, {})).toBe('Not logged in to Linear yet. Press Log in.');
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
      /has expired\. Press Log in again/,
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
      url: 'https://gmailmcp.googleapis.com/mcp/v1self',
      headers: { Authorization: 'Bearer ya29.token' },
    });

    const canva = await fieldsForToken('canva', { access_token: 'canva_token' });
    expect(connectorSpec('canva', {}, canva.secrets)?.headers).toEqual({ Authorization: 'Bearer canva_token' });
  });
});

describe('what a connector is for, and the most it can do', () => {
  const USE_CASES = CONNECTOR_USE_CASES.map((u) => u.id);

  it('gives every entry at least one use case, a risk and a tier', () => {
    for (const e of CONNECTOR_CATALOG) {
      expect(e.useCases.length, e.kind).toBeGreaterThan(0);
      for (const u of e.useCases) expect(USE_CASES, `${e.kind}: ${u}`).toContain(u);
      expect(new Set(e.useCases).size, e.kind).toBe(e.useCases.length);
      expect(Object.keys(CONNECTOR_RISK_LABELS), e.kind).toContain(e.risk);
      expect(['core', 'standard', 'specialist'], e.kind).toContain(e.tier);
    }
  });

  it('says who a pending connector waits on, and only a pending one', () => {
    for (const e of CONNECTOR_CATALOG) {
      if (e.status === 'requested') expect(Object.keys(CONNECTOR_BLOCKER_LABELS), e.kind).toContain(e.blocker);
      else expect(e.blocker, e.kind).toBeUndefined();
    }
  });

  it('keeps the money risk and the money flag the same thing', () => {
    for (const e of CONNECTOR_CATALOG) expect(e.risk === 'money', e.kind).toBe(e.money === true);
  });

  it('marks exactly the connectors that put things in public as publishing', () => {
    const publishing = CONNECTOR_CATALOG.filter((e) => e.risk === 'publishes').map((e) => e.kind);
    expect(publishing.sort()).toEqual([
      'beehiiv',
      'buffer',
      'climbx',
      'contentful',
      'facebook-pages',
      'framer',
      'higgsfield',
      'instagram',
      'lovable',
      'metricool',
      'netlify',
      'sanity',
      'typefully',
      'webflow',
      'wix',
      'wordpress',
      'x',
    ]);
    expect(publishesPublicly('typefully')).toBe(true);
    expect(publishesPublicly('slack')).toBe(false);
    expect(publishesPublicly(null)).toBe(false);
    expect(publishesPublicly('no-such-kind')).toBe(false);
  });

  it('offers something for every department on the site', () => {
    for (const u of USE_CASES) {
      const offered = offeredCatalog().filter((e) => e.status === 'available' && e.useCases.includes(u));
      expect(offered.length, u).toBeGreaterThan(0);
    }
  });
});

describe('the fifth batch: distribution, growth and the departments with no connector', () => {
  const SIGNED_IN = [
    'typefully', 'buffer', 'beehiiv', 'resend', 'customer-io', 'ahrefs', 'semrush',
    'posthog', 'mixpanel', 'datadog', 'fireflies', 'greenhouse', 'contentful', 'wordpress',
  ];

  it('signs in to each one through its vendor’s own hosted server', () => {
    for (const kind of SIGNED_IN) {
      expect(catalogEntry(kind), kind).toMatchObject({ auth: 'signin', transport: 'http', status: 'available' });
      expect(catalogEntry(kind)?.url, kind).toMatch(/^https:\/\//);
      expect(catalogEntry(kind)?.money, kind).toBeUndefined();
    }
  });

});

describe('connectors that can move money', () => {
  it('are exactly the payment, banking, trading and wallet-capable ones', () => {
    const money = CONNECTOR_CATALOG.filter((e) => e.money).map((e) => e.kind);
    expect(money.sort()).toEqual([
      'adyen',
      'alchemy-hosted',
      'coinbase',
      'coinbase-cdp',
      'helius',
      'mercury',
      'meta-ads',
      'paypal',
      'quickbooks',
      'ramp',
      'robinhood',
      'square',
      'stripe',
      'stripe-hosted',
    ]);
    expect(movesMoney('paypal')).toBe(true);
    expect(movesMoney('stripe-hosted')).toBe(true);
    expect(movesMoney('linear-hosted')).toBe(false);
    expect(movesMoney('metamask')).toBe(false);
    expect(movesMoney(null)).toBe(false);
    expect(movesMoney('no-such-kind')).toBe(false);
  });

  it('asks Coinbase for read scopes only, and nothing that trades or transfers', () => {
    const scopes = catalogEntry('coinbase')?.scopes ?? [];
    expect(scopes.length).toBeGreaterThan(0);
    for (const s of scopes) expect(s === 'offline_access' || /:read$/.test(s), s).toBe(true);
    for (const forbidden of ['mcp:orders:create', 'mcp:orders:delete', 'mcp:trades:create', 'mcp:transfers:create', 'mcp:portfolios:update']) {
      expect(scopes).not.toContain(forbidden);
    }
    // Nothing else narrows its scopes today; a new one should be a decision.
    expect(CONNECTOR_CATALOG.filter((e) => e.scopes).map((e) => e.kind).sort()).toEqual(['apollo', 'climbx', 'close', 'coinbase', 'gitlab-hosted', 'mercury', 'ramp']);
  });

  it('asks Mercury for read and renewal only, and nothing that requests a transfer', () => {
    expect(catalogEntry('mercury')?.scopes).toEqual(['read', 'offline_access']);
  });

  it('asks Ramp for read scopes only: no funds, cards, bank accounts, x402 or agent card details', () => {
    const scopes = catalogEntry('ramp')?.scopes ?? [];
    expect(scopes.length).toBeGreaterThan(0);
    for (const s of scopes) expect(/:read$/.test(s), s).toBe(true);
    for (const forbidden of ['funds:write', 'bank_accounts:write', 'cards:write', 'x402:write', 'x402_provisioning:write', 'cards:read_agentic']) {
      expect(scopes).not.toContain(forbidden);
    }
  });

  it('asks Apollo for search, enrichment and contacts: nothing that sends, buys or calls', () => {
    const scopes = catalogEntry('apollo')?.scopes ?? [];
    expect(scopes).toContain('mixed_people_api_search');
    for (const s of scopes) expect(s, s).not.toMatch(/^emailer_|purchase|send|phone_call|bulk_create|agent_task|^app_scopes$/);
    // Holding none of the scopes that spend, Apollo is not a money connector.
    expect(movesMoney('apollo')).toBe(false);
  });

  it('connects Robinhood, whose log-in can trade, only as a money connector: every trade asks', () => {
    expect(catalogEntry('robinhood')).toMatchObject({ status: 'available', money: true, risk: 'money', category: 'trading' });
    expect(movesMoney('robinhood')).toBe(true);
    expect(catalogEntry('robinhood')?.blurb).toMatch(/Every trade asks you first/);
  });
});

describe('watch-only wallets', () => {
  const WALLETS = ['metamask', 'coinbase-wallet', 'phantom'];
  const EVM = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
  const SOL = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

  it('have no secret field, and nothing that could hold a key or a recovery phrase', () => {
    for (const kind of WALLETS) {
      const e = catalogEntry(kind)!;
      expect(e.fields.length, kind).toBeGreaterThan(0);
      for (const f of e.fields) {
        expect(f.secret, `${kind}.${f.key}`).toBe(false);
        expect(`${f.key} ${f.label}`, `${kind}.${f.key}`).not.toMatch(/seed|phrase|mnemonic|private|secret|key/i);
      }
      expect(e.auth, kind).toBe('none');
      expect(e.money, kind).toBeUndefined();
    }
  });

  it('say plainly that Lobstack never asks for the phrase and never signs', () => {
    for (const kind of WALLETS) {
      const e = catalogEntry(kind)!;
      expect(e.blurb, kind).toMatch(/never asks for your (seed|recovery) phrase/i);
      expect(e.blurb, kind).toMatch(/never signs a transaction/i);
      expect(e.blurb, kind).toMatch(/read-only/i);
    }
  });

  it('refuse a bad address, a failed checksum, and a pasted recovery phrase', () => {
    expect(validateConnectorConfig('metamask', {})).toMatch(/at least one address/i);
    expect(validateConnectorConfig('metamask', { addresses: '0x1234' })).toMatch(/not an address/);
    // One character's case flipped: the checksum catches it.
    expect(validateConnectorConfig('metamask', { addresses: EVM.replace('d8dA', 'd8Da') })).toMatch(/fails its checksum/);
    const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    expect(validateConnectorConfig('metamask', { addresses: phrase })).toMatch(/recovery phrase/);
    expect(validateConnectorConfig('phantom', { addresses: phrase })).toMatch(/recovery phrase/);
    expect(validateConnectorConfig('phantom', { addresses: EVM })).toMatch(/not a Solana address/);
    expect(validateConnectorConfig('metamask', { addresses: `${EVM}, ${EVM.toLowerCase()}` })).toBeNull();
  });

  it('run the built-in server with the addresses in its environment and no secret at all', () => {
    const evm = connectorSpec('coinbase-wallet', { addresses: EVM.toLowerCase() }, {})!;
    expect(evm.transport).toBe('stdio');
    expect(evm.args?.at(-1)).toBe('--server=evm-wallet');
    // Canonical checksummed form, once.
    expect(evm.env).toEqual({ LOBSTACK_WALLET_ADDRESSES: EVM, LOBSTACK_WALLET_LABEL: 'Coinbase Wallet' });
    const sol = connectorSpec('phantom', { addresses: SOL }, {})!;
    expect(sol.args?.at(-1)).toBe('--server=solana-wallet');
    expect(sol.env).toEqual({ LOBSTACK_WALLET_ADDRESSES: SOL, LOBSTACK_WALLET_LABEL: 'Phantom' });
  });
});

describe('the second batch of recipes', () => {
  it('runs Telegram and Discord with the bot token in the environment, never in argv', () => {
    const tg = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
    expect(validateConnectorConfig('telegram', {}, {})).toMatch(/bot token is required/);
    expect(validateConnectorConfig('telegram', {}, { botToken: 'nope' })).toMatch(/does not look like a Telegram bot token/);
    const t = connectorSpec('telegram', {}, { botToken: tg })!;
    expect(t.env).toEqual({ TELEGRAM_BOT_TOKEN: tg });
    expect(JSON.stringify(t.args)).not.toContain(tg);
    expect(t.args?.at(-1)).toBe('--server=telegram');

    const dc = 'MTAwMDAwMDAwMDAwMDAwMDAw.GAbcde.abcdefghijklmnopqrstuvwxyz0123456789AB';
    const d = connectorSpec('discord', {}, { botToken: dc })!;
    expect(d.env).toEqual({ DISCORD_BOT_TOKEN: dc });
    expect(JSON.stringify(d.args)).not.toContain(dc);
  });

  it('runs Azure read-only unless changes are allowed, with telemetry off', () => {
    const ro = connectorSpec('azure', {}, {})!;
    expect(ro.args).toEqual(['-y', '@azure/mcp@latest', 'server', 'start', '--read-only']);
    expect(ro.env).toEqual({ AZURE_MCP_COLLECT_TELEMETRY: 'false' });
    const rw = connectorSpec('azure', { writes: 'yes', subscription: 'Prod' }, {})!;
    expect(rw.args).not.toContain('--read-only');
    expect(rw.env).toMatchObject({ AZURE_SUBSCRIPTION_ID: 'Prod' });
  });

  it('sends a pasted Perplexity key as the bearer, instead of the sign-in', () => {
    expect(connectorSpec('perplexity', {}, { token: 'pplx-key' })?.headers).toEqual({ Authorization: 'Bearer pplx-key' });
    expect(validateConnectorConfig('perplexity', {}, {})).toBe('Not logged in to Perplexity yet. Press Log in.');
  });

  it('refuses a waiting kind with no server, with its note', () => {
    for (const kind of ['pen-dev']) {
      expect(validateConnectorConfig(kind, {}, {}), kind).toBe(catalogEntry(kind)?.pendingNote);
      expect(connectorSpec(kind, {}, {}), kind).toBeNull();
    }
  });
});

describe('the third batch of recipes', () => {
  it('lets Hunter sign in, or sends a pasted key as the bearer instead', () => {
    expect(validateConnectorConfig('hunter', {}, {})).toBe('Not logged in to Hunter yet. Press Log in.');
    expect(validateConnectorConfig('hunter', {}, { token: 'hunter-key' })).toBeNull();
    const spec = connectorSpec('hunter', {}, { token: 'hunter-key' })!;
    expect(spec).toMatchObject({ transport: 'http', url: 'https://mcp.hunter.io/mcp', headers: { Authorization: 'Bearer hunter-key' } });
  });

  it('lets Apify sign in, or take a pasted token instead', () => {
    expect(validateConnectorConfig('apify', {}, {})).toBe('Not logged in to Apify yet. Press Log in.');
    expect(connectorSpec('apify', {}, { token: 'apify_api_x' })?.headers).toEqual({ Authorization: 'Bearer apify_api_x' });
  });

  it('keeps Exa’s sign-in address, `?login` and all', () => {
    expect(catalogEntry('exa')?.url).toBe('https://mcp.exa.ai/mcp?login');
  });

  it('reaches the x402 Bazaar with no credential, and without the tool that needs a payment', () => {
    expect(validateConnectorConfig('x402-bazaar', {}, {})).toBeNull();
    expect(connectorSpec('x402-bazaar', {}, {})).toEqual({
      name: 'x402-bazaar',
      transport: 'http',
      url: 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/mcp',
      headers: {},
      tools: ['search_resources', 'validate_endpoint'],
    });
    expect(catalogEntry('x402-bazaar')).toMatchObject({ auth: 'none', fields: [] });
    expect(catalogEntry('x402-bazaar')?.blurb).toMatch(/cannot pay/);
  });

  it('runs the onchain servers with the key in the environment, never in argv', () => {
    for (const [kind, pkg, envKey] of [
      ['alchemy', '@alchemy/mcp-server', 'ALCHEMY_API_KEY'],
      ['moralis', '@moralisweb3/api-mcp-server', 'MORALIS_API_KEY'],
      ['helius', 'helius-mcp', 'HELIUS_API_KEY'],
    ] as const) {
      expect(validateConnectorConfig(kind, {}, {}), kind).toBe('An API key is required.');
      const spec = connectorSpec(kind, {}, { apiKey: 'k-secret' })!;
      expect(spec.args, kind).toEqual(['-y', pkg]);
      expect(spec.env?.[envKey], kind).toBe('k-secret');
      expect(JSON.stringify(spec.args), kind).not.toContain('k-secret');
    }
    // Alchemy's send and swap need a wallet server; it is never named.
    expect(connectorSpec('alchemy', {}, { apiKey: 'k' })?.env).toEqual({ ALCHEMY_API_KEY: 'k' });
  });

  it('runs Helius with no wallet, on mainnet unless devnet is on', () => {
    const main = connectorSpec('helius', {}, { apiKey: 'k' })!;
    expect(main.env).toEqual({ HELIUS_API_KEY: 'k', HELIUS_NETWORK: 'mainnet-beta', HELIUS_MCP_SHARED_CREDENTIAL: '1' });
    expect(connectorSpec('helius', { devnet: 'yes' }, { apiKey: 'k' })?.env?.HELIUS_NETWORK).toBe('devnet');
  });

  it('runs CDP with its API key and never a wallet secret', () => {
    expect(validateConnectorConfig('coinbase-cdp', {}, { keyId: 'id' })).toMatch(/both required/);
    const spec = connectorSpec('coinbase-cdp', {}, { keyId: 'id', keySecret: 'shh-secret' })!;
    expect(spec.args).toEqual(['-y', '@coinbase/cdp-cli', 'mcp']);
    expect(spec.env).toEqual({ CDP_KEY_ID: 'id', CDP_KEY_SECRET: 'shh-secret' });
    expect(JSON.stringify(spec)).not.toContain('CDP_WALLET_SECRET');
    for (const f of catalogEntry('coinbase-cdp')!.fields) expect(f.key, f.key).not.toMatch(/wallet/i);
  });

  it('runs Adyen read-only on test by default, and live only with its prefix', () => {
    const ro = connectorSpec('adyen', {}, { apiKey: 'AQE-secret' })!;
    expect(ro.args).toEqual(['-y', '@adyen/mcp', '--env=TEST', `--tools=${ADYEN_READ_ONLY_TOOLS.join(',')}`]);
    expect(ro.tools).toEqual(ADYEN_READ_ONLY_TOOLS);
    expect(ro.env).toEqual({ ADYEN_API_KEY: 'AQE-secret' });
    expect(JSON.stringify(ro.args)).not.toContain('AQE-secret');
    for (const write of ['refund_payment', 'cancel_payment', 'create_payment_links', 'update_payment_link', 'test_merchant_webhook']) {
      expect(ADYEN_READ_ONLY_TOOLS).not.toContain(write);
    }

    expect(validateConnectorConfig('adyen', { live: 'yes' }, { apiKey: 'k' })).toMatch(/live URL prefix/);
    expect(validateConnectorConfig('adyen', { live: 'yes', livePrefix: 'not a prefix!' }, { apiKey: 'k' })).toMatch(/does not look like/);
    const live = connectorSpec('adyen', { live: 'yes', livePrefix: '1797a841fbb37ca7-AdyenDemo', writes: 'yes' }, { apiKey: 'k' })!;
    expect(live.args).toEqual(['-y', '@adyen/mcp', '--env=LIVE', '--livePrefix=1797a841fbb37ca7-AdyenDemo']);
    expect(live.tools).toBeUndefined();
  });
});

describe('the fourth batch: ClimbX, and sign-in where a key used to be the only way', () => {
  it('signs in to ClimbX with read, write and a renewable grant, or takes a pasted key', () => {
    const e = catalogEntry('climbx')!;
    expect(e).toMatchObject({ auth: 'signin', status: 'available', transport: 'http', url: 'https://climbx.so/mcp', category: 'social' });
    expect(e.scopes).toEqual(['climbx:read', 'climbx:write', 'offline_access']);
    expect(validateConnectorConfig('climbx', {}, {})).toBe('Not logged in to ClimbX yet. Press Log in.');
    expect(connectorSpec('climbx', {}, { token: 'climbx_sk_x' })?.headers).toEqual({ Authorization: 'Bearer climbx_sk_x' });
  });

  it('signs in to GitLab.com with only the mcp scope, replacing the token kind', () => {
    const e = catalogEntry('gitlab-hosted')!;
    expect(e).toMatchObject({ auth: 'signin', url: 'https://gitlab.com/api/v4/mcp', fields: [] });
    expect(e.scopes).toEqual(['mcp']);
    expect(validateConnectorConfig('gitlab-hosted', {}, {})).toBe('Not logged in to GitLab yet. Press Log in.');
    expect(catalogEntry('gitlab')?.legacy).toBe(true);
  });

  it('signs in to Alchemy’s hosted server, marked as one that can move money, replacing the key kind', () => {
    expect(catalogEntry('alchemy-hosted')).toMatchObject({ auth: 'signin', url: 'https://mcp.alchemy.com/mcp', money: true });
    expect(movesMoney('alchemy-hosted')).toBe(true);
    expect(catalogEntry('alchemy')).toMatchObject({ auth: 'token', transport: 'stdio', legacy: true });
    expect(movesMoney('alchemy')).toBe(false);
  });
});

describe('the agent templates, against the catalogue they name', () => {
  it('name only connector kinds that exist', () => {
    for (const t of BOT_TEMPLATES) {
      for (const k of [...t.connectorKinds, ...t.moreConnectorKinds]) expect(catalogEntry(k), `${t.id}: ${k}`).toBeDefined();
    }
  });

  it('need only connectors somebody can add today', () => {
    /* A pending connector may be nice to have -- it is attached the day it
       lands -- but a job that cannot run without one is a job nobody can start. */
    for (const t of BOT_TEMPLATES) {
      for (const k of t.connectorKinds) expect(catalogEntry(k)?.status, `${t.id}: ${k}`).toBe('available');
    }
  });

  it('give Launch Distributor something to publish with, and say it always asks', () => {
    const t = BOT_TEMPLATES.find((x) => x.id === 'launch-distributor');
    expect(t?.connectorKinds.some((k) => publishesPublicly(k))).toBe(true);
    expect(t?.alwaysAsks.join(' ')).toMatch(/Every public post/);
  });
});

describe('the team batch: Salesforce, Zendesk, Asana and ClickUp', () => {
  it('signs in to ClickUp’s own hosted server', () => {
    expect(catalogEntry('clickup')).toMatchObject({
      auth: 'signin',
      transport: 'http',
      status: 'available',
      url: 'https://mcp.clickup.com/mcp',
      category: 'projects',
    });
    expect(validateConnectorConfig('clickup', {}, {})).toBe('Not logged in to ClickUp yet. Press Log in.');
  });
});

describe('the store batch: thirty apps through their own hosted servers', () => {
  const LOG_IN = [
    'trello', 'basecamp', 'ticktick', 'evernote', 'granola', 'fathom', 'lucid', 'superhuman',
    'jotform', 'mailchimp', 'klaviyo', 'close', 'help-scout', 'pandadoc', 'wix', 'framer', 'fal',
    'runway', 'descript', 'postman', 'context7', 'neon', 'netlify', 'railway', 'grafana',
  ];

  it('logs in to twenty-five of them with a button', () => {
    expect(LOG_IN).toHaveLength(25);
    for (const kind of LOG_IN) {
      const e = catalogEntry(kind)!;
      expect(e, kind).toMatchObject({ auth: 'signin', transport: 'http', status: 'available' });
      expect(e.money, kind).toBeUndefined();
      expect(e.fields.some((f) => f.required), kind).toBe(false);
      expect(validateConnectorConfig(kind, {}, {}), kind).toBe(`Not logged in to ${e.label} yet. Press Log in.`);
    }
  });

  it('offers no log-in to Read AI, whose own page doesn’t open', () => {
    expect(catalogEntry('read-ai')).toMatchObject({ status: 'requested', blocker: 'vendor' });
    expect(validateConnectorConfig('read-ai', {}, {})).toMatch(/Waiting on Read AI/);
  });

  it('says “Log in” and “agents” in everything a person reads', () => {
    for (const kind of [...LOG_IN, 'read-ai', 'hootsuite', 'coda', 'huggingface', 'kiwi']) {
      const e = catalogEntry(kind)!;
      const words = [e.blurb, ...e.examples, ...e.fields.flatMap((f) => [f.label, f.help ?? '', f.link?.label ?? ''])].join(' ');
      expect(words, kind).not.toMatch(/\bsign(ed|ing)?[ -]?in\b|\bbots?\b/i);
    }
  });

  it('takes a pasted token instead of the log-in for TickTick and Postman', () => {
    for (const kind of ['ticktick', 'postman']) {
      expect(connectorSpec(kind, {}, { token: 'tok_x' })?.headers, kind).toEqual({ Authorization: 'Bearer tok_x' });
    }
  });

  it('asks Coda and Hugging Face for a token, never to press a Log in button they do not have', () => {
    for (const kind of ['coda', 'huggingface']) {
      const e = catalogEntry(kind)!;
      expect(e, kind).toMatchObject({ auth: 'token', transport: 'http', status: 'available' });
      expect(validateConnectorConfig(kind, {}, {}), kind).toMatch(/token is required/);
      expect(connectorSpec(kind, {}, { token: '  ' }), kind).toBeNull();
      expect(connectorSpec(kind, {}, { token: ' tok_x ' }), kind).toEqual({
        name: kind,
        transport: 'http',
        url: e.url,
        headers: { Authorization: 'Bearer tok_x' },
      });
    }
    // Without `?login` Hugging Face answers anybody, so a wrong token would look fine.
    expect(catalogEntry('huggingface')?.url).toBe('https://huggingface.co/mcp?login');
  });

  it('lets Close read and make safe changes, and nothing that sends or deletes', () => {
    expect(catalogEntry('close')?.scopes).toEqual(['mcp.read', 'mcp.write_safe', 'offline_access']);
  });

  it('asks before every change on Wix and Framer, which can publish, and not on Hootsuite, which only drafts', () => {
    expect(publishesPublicly('wix')).toBe(true);
    expect(publishesPublicly('framer')).toBe(true);
    expect(catalogEntry('hootsuite')?.risk).toBe('writes');
  });

  it('opens Kiwi.com with no credential, and only its flight search', () => {
    expect(validateConnectorConfig('kiwi', {}, {})).toBeNull();
    expect(connectorSpec('kiwi', {}, {})).toEqual({
      name: 'kiwi',
      transport: 'http',
      url: 'https://mcp.kiwi.com',
      headers: {},
      tools: ['search-flight'],
    });
  });
});

describe('the second store batch: twenty-nine more, Monid and Treg among them', () => {
  const LOG_IN = [
    'monid', 'treg', 'tally', 'amplitude', 'shortcut', 'whimsical', 'brevo', 'mailerlite', 'bitly',
    'metricool', 'readwise', 'raindrop', 'openrouter', 'brightdata', 'betterstack', 'honeycomb', 'sanity', 'ifttt',
    'consensus', 'productboard', 'lemlist', 'lovable', 'circleback', 'upstash', 'motherduck', 'cloudinary', 'agentmail',
  ];
  const OPEN = ['coingecko', 'trivago'];

  it('logs in to twenty-seven of them with a button', () => {
    expect(LOG_IN).toHaveLength(27);
    for (const kind of LOG_IN) {
      const e = catalogEntry(kind)!;
      expect(e, kind).toMatchObject({ auth: 'signin', transport: 'http', status: 'available' });
      expect(e.fields.some((f) => f.required), kind).toBe(false);
      expect(validateConnectorConfig(kind, {}, {}), kind).toBe(`Not logged in to ${e.label} yet. Press Log in.`);
    }
  });

  it('opens CoinGecko and trivago with no credential', () => {
    for (const kind of OPEN) {
      expect(validateConnectorConfig(kind, {}, {}), kind).toBeNull();
      expect(connectorSpec(kind, {}, {}), kind).toMatchObject({ transport: 'http', url: catalogEntry(kind)!.url, headers: {} });
    }
  });

  it('takes a pasted token instead of the log-in for Brevo, Bitly and Raindrop.io', () => {
    for (const kind of ['brevo', 'bitly', 'raindrop']) {
      expect(connectorSpec(kind, {}, { token: ' tok_x ' })?.headers, kind).toEqual({ Authorization: 'Bearer tok_x' });
    }
  });

  it('says “Log in” and “agents” in everything a person reads', () => {
    for (const kind of [...LOG_IN, ...OPEN]) {
      const e = catalogEntry(kind)!;
      const words = [e.blurb, ...e.examples, ...e.fields.flatMap((f) => [f.label, f.help ?? '', f.link?.label ?? ''])].join(' ');
      expect(words, kind).not.toMatch(/\bsign(ed|ing)?[ -]?in\b|\bbots?\b|\u2014/i);
    }
  });
});

describe('1Password, through a service account, with nothing to install', () => {
  const OPS = 'ops_' + 'eyJzaWduSW5BZGRyZXNzIjoibXkuMXBhc3N3b3JkLmNvbSIsInVzZXJBdXRoIjp7Im1ldGhvZCI6IlNSUGctNDA5NiJ9fQ';

  it('is the 1Password in the library, and the desktop-app kind is legacy', () => {
    const e = catalogEntry('1password-vault');
    expect(e).toMatchObject({ label: '1Password', auth: 'token', transport: 'stdio', status: 'available', risk: 'writes' });
    expect(e?.legacy).toBeUndefined();
    expect(e?.money).toBeUndefined();
    expect(e?.fields.find((f) => f.key === 'token')).toMatchObject({ secret: true, required: true });
    expect(catalogEntry('1password')?.legacy).toBe(true);
  });

  it('checks the token’s shape and passes it in the environment, never argv', () => {
    expect(validateConnectorConfig('1password-vault', {}, {})).toMatch(/service account token is required/);
    expect(validateConnectorConfig('1password-vault', {}, { token: 'not-a-token' })).toMatch(/starts with ops_/);
    expect(validateConnectorConfig('1password-vault', {}, { token: OPS })).toBeNull();
    const spec = connectorSpec('1password-vault', {}, { token: OPS })!;
    expect(spec.transport).toBe('stdio');
    expect(spec.args?.at(-1)).toBe('--server=onepassword');
    expect(JSON.stringify(spec.args)).not.toContain(OPS);
    expect(spec.env).toEqual({ OP_SERVICE_ACCOUNT_TOKEN: OPS });
  });

  it('turns on its one write tool only when changes are allowed', () => {
    expect(connectorSpec('1password-vault', { writes: 'yes' }, { token: OPS })?.env).toEqual({
      OP_SERVICE_ACCOUNT_TOKEN: OPS,
      LOBSTACK_ONEPASSWORD_WRITES: '1',
    });
  });
});

describe('1Password, through its own Environments server (legacy)', () => {
  it('runs the desktop app’s command, with nothing to paste and no secret field at all', () => {
    const e = catalogEntry('1password');
    expect(e).toMatchObject({ auth: 'local', transport: 'stdio', status: 'available', risk: 'writes' });
    expect(e?.fields.some((f) => f.secret)).toBe(false);
    expect(e?.money).toBeUndefined();
    expect(connectorSpec('1password', {}, {})).toMatchObject({ transport: 'stdio', command: '1password-mcp', args: [] });
  });

  it('offers only the tools that read, unless changes are allowed', () => {
    expect(connectorSpec('1password', {}, {})?.tools).toEqual([...ONEPASSWORD_READ_ONLY_TOOLS]);
    for (const t of ONEPASSWORD_READ_ONLY_TOOLS) expect(t, t).toMatch(/^(authenticate|list_)/);
    expect(connectorSpec('1password', { writes: 'yes' }, {})?.tools).toBeUndefined();
  });

  it('says what to turn on when 1Password does not answer', () => {
    const msg = onePasswordHint('spawn 1password-mcp ENOENT');
    expect(msg).toMatch(/Settings › Developer › Integrate with MCP clients/);
    expect(msg).toMatch(/ENOENT/);
  });
});
