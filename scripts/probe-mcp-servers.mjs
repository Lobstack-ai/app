#!/usr/bin/env node
/**
 * Which hosted MCP servers can a desktop app sign in to by itself?
 *
 *   NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs          # table
 *   NODE_USE_ENV_PROXY=1 node scripts/probe-mcp-servers.mjs --json   # raw
 *
 * For each candidate URL, with no credential at all:
 *
 *   1. POST an MCP `initialize`. A server that wants sign-in answers 401 with a
 *      WWW-Authenticate header, ideally naming its `resource_metadata`.
 *   2. Fetch the protected-resource metadata (RFC 9728) — from that header,
 *      else `/.well-known/oauth-protected-resource[/path]`.
 *   3. Fetch the authorization server's metadata (RFC 8414, then OIDC).
 *   4. Record: did it answer, who is the authorization server, is there a
 *      `registration_endpoint` (dynamic client registration — the only way an
 *      app with no pre-arranged client can sign in), and is PKCE S256 listed.
 *
 * Discovery goes through the MCP SDK's own functions, so what this reports is
 * what `auth()` in the app will see. Without `--register`, nothing here
 * registers a client or sends a token; every request is a read a browser
 * could make.
 *
 * `--register` goes one step further, and it is the step that matters: an
 * advertised `registration_endpoint` is not the same as one that accepts us.
 * Some vendors (Vercel, Figma, Canva at the time of writing) publish DCR and
 * then refuse any client not on their list, or any loopback redirect. So it
 * registers a public client exactly as the app does — client_name "Lobstack",
 * redirect `http://127.0.0.1:8787/oauth/mcp/callback`, PKCE, no secret — and
 * then GETs the authorization URL the SDK builds, without following it, to see
 * whether it leads to a login page or an error. That is one registration per
 * vendor, the same thing every user's first sign-in does.
 *
 * A candidate with `redirect` registers that instead of the loopback: the
 * https hand-back page on lobstack.ai, for a server that refuses http
 * redirects (catalog.ts `redirect: 'https'`). Its state is shaped as the app
 * shapes it for the hand-back, `<port>.<nonce>`.
 */

import {
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  extractWWWAuthenticateParams,
  registerClient,
  startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js';

const REGISTER = process.argv.includes('--register');
const REDIRECT = 'http://127.0.0.1:8787/oauth/mcp/callback';
/** The https hand-back page (the site's src/lib/mcp-callback.ts). Keep in step with the app's relay origin. */
const HTTPS_REDIRECT = 'https://www.lobstack.ai/oauth/mcp/callback';

export const CANDIDATES = [
  { name: 'Linear', urls: ['https://mcp.linear.app/mcp'] },
  { name: 'Notion', urls: ['https://mcp.notion.com/mcp'] },
  { name: 'Atlassian', urls: ['https://mcp.atlassian.com/v1/mcp', 'https://mcp.atlassian.com/v2/mcp', 'https://mcp.atlassian.com/v1/sse'] },
  { name: 'Supabase', urls: ['https://mcp.supabase.com/mcp'] },
  { name: 'monday.com', urls: ['https://mcp.monday.com/mcp', 'https://mcp.monday.com/sse'] },
  { name: 'Miro', urls: ['https://mcp.miro.com/', 'https://mcp.miro.com/mcp'] },
  { name: 'Sentry', urls: ['https://mcp.sentry.dev/mcp'] },
  { name: 'Cloudflare', urls: ['https://mcp.cloudflare.com/mcp', 'https://bindings.mcp.cloudflare.com/mcp', 'https://observability.mcp.cloudflare.com/mcp'] },
  { name: 'Cloudflare docs', urls: ['https://docs.mcp.cloudflare.com/mcp'] },
  { name: 'Webflow', urls: ['https://mcp.webflow.com/mcp', 'https://mcp.webflow.com/sse'] },
  { name: 'Dropbox', urls: ['https://mcp.dropbox.com/mcp'] },
  { name: 'Stripe', urls: ['https://mcp.stripe.com', 'https://mcp.stripe.com/mcp'] },
  { name: 'Airtable', urls: ['https://mcp.airtable.com/mcp'] },
  { name: 'Intercom', urls: ['https://mcp.intercom.com/mcp', 'https://mcp.intercom.com/sse'] },
  { name: 'Zapier', urls: ['https://mcp.zapier.com/api/v1/connect', 'https://mcp.zapier.com/api/mcp/mcp'] },
  { name: 'Vercel', urls: ['https://mcp.vercel.com', 'https://mcp.vercel.com/mcp'] },
  { name: 'Figma', urls: ['https://mcp.figma.com/mcp'] },
  { name: 'Canva', urls: ['https://mcp.canva.com/mcp'] },
  { name: 'GitHub', urls: ['https://api.githubcopilot.com/mcp/'] },
  { name: 'Todoist', urls: ['https://ai.todoist.net/mcp'] },
  /*
   * The login-connectors batch, 2026-09-29. Azure DevOps and Microsoft Learn
   * are here to record what they answer, not because they are catalogued.
   */
  { name: 'AWS', urls: ['https://aws-mcp.us-east-1.api.aws/mcp'] },
  { name: 'Azure DevOps', urls: ['https://mcp.dev.azure.com/lobstack'] },
  { name: 'Microsoft Learn', urls: ['https://learn.microsoft.com/api/mcp'] },
  // Refuses http redirects ("must start with https in Production"): signs in through the hand-back page.
  { name: 'Calendly', urls: ['https://mcp.calendly.com', 'https://mcp.calendly.com/mcp'], redirect: HTTPS_REDIRECT },
  { name: 'Zoom', urls: ['https://mcp.zoom.us/mcp/zoom/streamable'] },
  { name: 'Cal.com', urls: ['https://mcp.cal.com/mcp'] },
  { name: 'Perplexity', urls: ['https://api.perplexity.ai/mcp'] },
  { name: 'Meta Ads', urls: ['https://mcp.facebook.com/ads'] },
  { name: 'Meta Instagram', urls: ['https://mcp.facebook.com/instagram'] },
  { name: 'Meta WhatsApp Business Tools', urls: ['https://mcp.facebook.com/whatsapp_business_tools'] },
  { name: 'X', urls: ['https://api.x.com/mcp'] },
  { name: 'Shopify', urls: ['https://setup.shopify.com/mcp'] },
  // `/mcp` first: `/http` is a 404 that still advertises a registration endpoint.
  { name: 'PayPal', urls: ['https://mcp.paypal.com/mcp', 'https://mcp.paypal.com/http', 'https://mcp.paypal.com'] },
  { name: 'HeyGen', urls: ['https://mcp.heygen.com/mcp/v1/', 'https://mcp.heygen.com/mcp/v1'] },
  { name: 'Higgsfield', urls: ['https://mcp.higgsfield.ai/mcp'] },
  /*
   * Registered and sent to the authorize page with the READ scopes the app
   * asks for (catalog.ts, `coinbase.scopes`), not every scope the server
   * lists -- so this checks the request the app really makes. Keep the two in
   * step by hand.
   */
  {
    name: 'Coinbase',
    urls: ['https://agents.coinbase.com/mcp'],
    scope: 'mcp:accounts:read mcp:portfolios:read mcp:products:read mcp:orders:read mcp:trades:read offline_access',
  },
  /*
   * The third batch, 2026-10-07: leads, scraping, search, CRM, banking,
   * payments, trading. Apollo, Mercury and Ramp are probed with the narrowed
   * scopes the app asks for (catalog.ts `scopes`); keep them in step by hand,
   * as with Coinbase. Robinhood and HubSpot are here to record what they
   * answer: both are `requested`.
   */
  {
    name: 'Apollo',
    urls: ['https://mcp.apollo.io/mcp'],
    scope:
      'read_user_profile mixed_people_api_search mixed_companies_search organizations_search people_match ' +
      'people_bulk_match organizations_enrich organizations_bulk_enrich organizations_job_posting contacts_search ' +
      'contact_read contact_write contact_update api_usage_stats_read credit_usage_stats_read',
  },
  { name: 'Clay', urls: ['https://api.clay.com/v3/mcp'] },
  { name: 'Scrap.io', urls: ['https://scrap.io/mcp'] },
  { name: 'Hunter', urls: ['https://mcp.hunter.io/mcp'] },
  { name: 'Lusha', urls: ['https://mcp.lusha.com'] },
  { name: 'ZoomInfo', urls: ['https://mcp.zoominfo.com/mcp'] },
  { name: 'Apify', urls: ['https://mcp.apify.com'] },
  { name: 'Firecrawl', urls: ['https://mcp.firecrawl.dev/v2/mcp-oauth'] },
  { name: 'Exa', urls: ['https://mcp.exa.ai/mcp?login'] },
  { name: 'Tavily', urls: ['https://mcp.tavily.com/mcp/'] },
  { name: 'Attio', urls: ['https://mcp.attio.com/mcp'] },
  { name: 'HubSpot', urls: ['https://mcp.hubspot.com'] },
  { name: 'Robinhood', urls: ['https://agent.robinhood.com/mcp/trading'] },
  { name: 'Square', urls: ['https://mcp.squareup.com/mcp'] },
  { name: 'Mercury', urls: ['https://mcp.mercury.com/mcp'], scope: 'read offline_access' },
  {
    name: 'Ramp',
    urls: ['https://mcp.ramp.com/mcp'],
    scope:
      'bills:read cards:read departments:read entities:read limits:read locations:read memos:read ' +
      'purchase_orders:read reimbursements:read spend_programs:read transactions:read users:read vendors:read ' +
      'treasury:read accounting:read ai_spend:read tasks:read business:read trips:read statements:read ' +
      'workflows:read unified_requests:read sourcing:read merchants:read spend_requests:read reporting:read ' +
      'agent_wallet_policy:read audit_logs:read bank_accounts:read agent_account_numbers:read',
  },
  // Open: no sign-in at all. Recorded so the table says so.
  { name: 'x402 Bazaar', urls: ['https://api.cdp.coinbase.com/platform/v2/x402/discovery/mcp'] },
  // 2026-10-14: ClimbX, and the connectors that still take a pasted key.
  { name: 'ClimbX', urls: ['https://climbx.so/mcp'] },
  { name: 'GitLab', urls: ['https://gitlab.com/api/v4/mcp'] },
  { name: 'Slack', urls: ['https://mcp.slack.com/mcp'] },
  { name: 'Alchemy', urls: ['https://mcp.alchemy.com/mcp'] },
  { name: 'Moralis', urls: ['https://mcp.moralis.io/mcp'] },
  { name: 'Helius', urls: ['https://mcp.helius.dev/mcp'] },
  { name: 'Brave Search', urls: ['https://mcp.search.brave.com/mcp'] },
  { name: 'Adyen', urls: ['https://mcp.adyen.com/mcp'] },
  { name: 'MongoDB', urls: ['https://mcp.mongodb.com/mcp'] },
  { name: 'Coinbase CDP', urls: ['https://api.cdp.coinbase.com/mcp'] },
  { name: 'Google Gmail', urls: ['https://gmailmcp.googleapis.com/mcp/v1'] },
  /*
   * 2026-10-22: the team batch. Asana and Salesforce are here to record what
   * they answer: Asana has no dynamic registration (an MCP app with a client
   * secret, developers.asana.com/docs/integrating-with-asanas-mcp-server), and
   * Salesforce signs in only through an External Client App created in each
   * customer's own org (developer.salesforce.com/docs/platform/hosted-mcp-servers).
   */
  { name: 'ClickUp', urls: ['https://mcp.clickup.com/mcp'] },
  { name: 'Asana', urls: ['https://mcp.asana.com/v2/mcp'] },
  { name: 'Salesforce', urls: ['https://api.salesforce.com/platform/mcp/v1/platform/sobject-all'] },
  // 2026-12-30: the store batch. Close is probed with the narrowed scopes the app asks for; keep them in step by hand.
  { name: 'Trello', urls: ['https://mcp.trello.com/v1'] },
  { name: 'Basecamp', urls: ['https://mcp.basecamp.com/mcp'] },
  { name: 'TickTick', urls: ['https://mcp.ticktick.com'] },
  { name: 'Evernote', urls: ['https://mcp.evernote.com/mcp'] },
  { name: 'Granola', urls: ['https://mcp.granola.ai/mcp'] },
  { name: 'Fathom', urls: ['https://api.fathom.ai/mcp'] },
  { name: 'Read AI', urls: ['https://api.read.ai/mcp'] },
  { name: 'Lucid', urls: ['https://mcp.lucid.app/mcp'] },
  { name: 'Superhuman Mail', urls: ['https://mcp.mail.superhuman.com/mcp'] },
  { name: 'Jotform', urls: ['https://mcp.jotform.com'] },
  { name: 'Mailchimp', urls: ['https://mcp.mailchimp.com/mcp'] },
  { name: 'Klaviyo', urls: ['https://mcp.klaviyo.com/mcp'] },
  { name: 'Hootsuite', urls: ['https://mcp.hootsuite.com/perch'] },
  { name: 'Close', urls: ['https://mcp.close.com/mcp'], scope: 'mcp.read mcp.write_safe offline_access' },
  { name: 'Help Scout', urls: ['https://mcp.helpscout.net/mcp'] },
  { name: 'PandaDoc', urls: ['https://mcp.pandadoc.com/v1/mcp'] },
  { name: 'Wix', urls: ['https://mcp.wix.com/mcp'] },
  { name: 'Framer', urls: ['https://mcp.framer.com/mcp'] },
  { name: 'fal', urls: ['https://mcp.fal.ai/mcp-relay'] },
  { name: 'Runway', urls: ['https://mcp.runwayml.com/mcp'] },
  { name: 'Descript', urls: ['https://api.descript.com/v2/mcp'] },
  { name: 'Postman', urls: ['https://mcp.postman.com/minimal'] },
  { name: 'Context7', urls: ['https://mcp.context7.com/mcp/oauth'] },
  { name: 'Neon', urls: ['https://mcp.neon.tech/mcp'] },
  { name: 'Netlify', urls: ['https://mcp.netlify.com/mcp'] },
  { name: 'Railway', urls: ['https://mcp.railway.com'] },
  { name: 'Grafana Cloud', urls: ['https://mcp.grafana.com/mcp'] },
  // Here to record what they answer: Coda and Hugging Face take a pasted token, Kiwi.com is open.
  { name: 'Coda', urls: ['https://coda.io/apis/mcp'] },
  { name: 'Hugging Face', urls: ['https://huggingface.co/mcp?login'] },
  { name: 'Kiwi.com', urls: ['https://mcp.kiwi.com'] },
  // 2026-12-30: the second store batch. CoinGecko and trivago are open. Typeform is here to record what it answers: it registers only apps on its list.
  { name: 'Monid', urls: ['https://mcp.monid.ai/v1'] },
  { name: 'Treg', urls: ['https://treg.to/mcp/'] },
  { name: 'Typeform', urls: ['https://api.typeform.com/mcp'] },
  { name: 'Tally', urls: ['https://api.tally.so/mcp'] },
  { name: 'Amplitude', urls: ['https://mcp.amplitude.com/mcp'] },
  { name: 'Shortcut', urls: ['https://mcp.shortcut.com/mcp'] },
  { name: 'Whimsical', urls: ['https://mcp.whimsical.com/mcp'] },
  { name: 'Brevo', urls: ['https://mcp.brevo.com/v1/brevo/mcp'] },
  { name: 'MailerLite', urls: ['https://mcp.mailerlite.com/mcp'] },
  { name: 'Bitly', urls: ['https://api-ssl.bitly.com/v4/mcp'] },
  { name: 'Metricool', urls: ['https://ai.metricool.com/mcp'] },
  { name: 'Readwise', urls: ['https://mcp2.readwise.io/mcp'] },
  { name: 'Raindrop.io', urls: ['https://api.raindrop.io/rest/v2/ai/mcp'] },
  { name: 'OpenRouter', urls: ['https://mcp.openrouter.ai/mcp'] },
  { name: 'Bright Data', urls: ['https://mcp.brightdata.com/mcp'] },
  { name: 'Better Stack', urls: ['https://mcp.betterstack.com'] },
  { name: 'Honeycomb', urls: ['https://mcp.honeycomb.io/mcp'] },
  { name: 'Sanity', urls: ['https://mcp.sanity.io'] },
  { name: 'IFTTT', urls: ['https://ifttt.com/mcp'] },
  { name: 'Consensus', urls: ['https://mcp.consensus.app/mcp'] },
  { name: 'CoinGecko', urls: ['https://mcp.api.coingecko.com/mcp'] },
  { name: 'Productboard', urls: ['https://mcp.productboard.com'] },
  { name: 'lemlist', urls: ['https://app.lemlist.com/mcp'] },
  { name: 'Lovable', urls: ['https://mcp.lovable.dev'] },
  { name: 'Circleback', urls: ['https://circleback.ai/api/mcp'] },
  { name: 'Upstash', urls: ['https://mcp.upstash.com/mcp'] },
  { name: 'MotherDuck', urls: ['https://api.motherduck.com/mcp'] },
  { name: 'Cloudinary', urls: ['https://asset-management.mcp.cloudinary.com/mcp'] },
  { name: 'trivago', urls: ['https://mcp.trivago.com/mcp'] },
  { name: 'AgentMail', urls: ['https://mcp.agentmail.to/mcp'] },
];

const TIMEOUT = 15_000;

function timedFetch(input, init = {}) {
  return fetch(input, { ...init, signal: AbortSignal.timeout(TIMEOUT), redirect: 'follow' });
}

const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'lobstack-probe', version: '0' },
  },
});

async function probeUrl(url, scope, redirect = REDIRECT) {
  const row = {
    url,
    reachable: false,
    status: null,
    wwwAuthenticate: false,
    resourceMetadataUrl: null,
    resource: null,
    authServer: null,
    registration: false,
    pkceS256: false,
    cimd: false,
    scopes: null,
    note: '',
  };
  let res;
  try {
    res = await timedFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
      },
      body: INITIALIZE,
    });
  } catch (err) {
    row.note = `no answer: ${err?.cause?.code ?? err?.name ?? err}`;
    return row;
  }
  row.reachable = true;
  row.status = res.status;
  const header = res.headers.get('www-authenticate');
  row.wwwAuthenticate = Boolean(header);
  const params = extractWWWAuthenticateParams(res);
  if (params.resourceMetadataUrl) row.resourceMetadataUrl = String(params.resourceMetadataUrl);
  try {
    await res.body?.cancel();
  } catch {
    /* already consumed */
  }

  let prm;
  try {
    prm = await discoverOAuthProtectedResourceMetadata(
      url,
      params.resourceMetadataUrl ? { resourceMetadataUrl: params.resourceMetadataUrl } : {},
      timedFetch,
    );
  } catch (err) {
    row.note = `no protected-resource metadata (${String(err?.message ?? err).slice(0, 80)})`;
  }
  if (prm) {
    row.resource = prm.resource ?? null;
    row.authServer = prm.authorization_servers?.[0] ?? null;
    row.scopes = prm.scopes_supported ?? null;
  }
  // The SDK falls back to the server's own origin when there is no PRM; so do we.
  const asUrl = row.authServer ?? new URL('/', url).href;
  let asm;
  try {
    asm = await discoverAuthorizationServerMetadata(asUrl, { fetchFn: timedFetch });
  } catch (err) {
    row.note = [row.note, `AS metadata error (${String(err?.message ?? err).slice(0, 80)})`].filter(Boolean).join('; ');
  }
  if (asm) {
    if (!row.authServer) row.authServer = `${asm.issuer ?? asUrl} (fallback: server origin)`;
    row.registration = Boolean(asm.registration_endpoint);
    row.pkceS256 = (asm.code_challenge_methods_supported ?? []).includes('S256');
    row.cimd = asm.client_id_metadata_document_supported === true;
    if (!row.scopes && asm.scopes_supported) row.scopes = asm.scopes_supported;
  } else if (!row.note) {
    row.note = 'no authorization-server metadata';
  }
  if (REGISTER && asm?.registration_endpoint) {
    Object.assign(row, await tryRegister(row.authServer.replace(/ \(fallback.*$/, ''), asm, prm, url, scope, redirect));
  }
  return row;
}

/** Register as the app would, then see where the authorization URL leads. */
async function tryRegister(authServerUrl, metadata, prm, serverUrl, scopeOverride, redirect) {
  const out = {
    registered: null,
    authorizePage: null,
    ...(scopeOverride ? { requestedScope: scopeOverride } : {}),
    ...(redirect !== REDIRECT ? { redirect } : {}),
  };
  // What the app asks for: a connector's own scopes where it names them, else every scope listed.
  const scope = scopeOverride ?? prm?.scopes_supported?.join(' ');
  let client;
  try {
    client = await registerClient(authServerUrl, {
      metadata,
      clientMetadata: {
        client_name: 'Lobstack',
        redirect_uris: [redirect],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      scope,
      fetchFn: timedFetch,
    });
    out.registered = 'yes';
  } catch (err) {
    out.registered = `refused: ${String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 120)}`;
    return out;
  }
  try {
    const { authorizationUrl } = await startAuthorization(authServerUrl, {
      metadata,
      clientInformation: client,
      redirectUrl: redirect,
      scope,
      // Shaped like the app's: 32 random bytes, base64url (mcpAuth.ts `signInState`). Mercury refuses a state under 8 characters.
      state: redirect === REDIRECT ? 'p'.repeat(43) : `8787.${'p'.repeat(43)}`,
      resource: prm?.resource ? new URL(prm.resource) : new URL(serverUrl),
    });
    // Follow up to four hops by hand, stopping if one comes back to us.
    let at = authorizationUrl;
    let res;
    let note = '';
    for (let hop = 0; hop < 5; hop += 1) {
      res = await fetch(at, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) });
      const location = res.headers.get('location');
      if (!location || res.status < 300 || res.status >= 400) break;
      const next = new URL(location, at);
      if (next.href.startsWith(redirect)) {
        note = `redirected back with error=${next.searchParams.get('error') ?? '?'} ${next.searchParams.get('error_description') ?? ''}`.trim();
        break;
      }
      at = next;
    }
    if (!note) {
      const body = res.status === 200 ? (await res.text()).slice(0, 20000) : '';
      const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)?.[1]?.trim() ?? '';
      /* What the page says, without what its scripts say. Only read here, never shown as a page. */
      const words = body.split(/<script\b/i).map((part, i) => (i === 0 ? part : part.slice(Math.max(0, part.search(/<\/script/i))))).join(' ');
      const refused = /not (allowed|approved|authori[sz]ed)|invalid[_ ]client|unauthori[sz]ed[_ ]client|error/i.exec(words)?.[0];
      note = `${res.status} at ${at.host}${at.pathname}`.slice(0, 90) + (title ? ` "${title.slice(0, 50)}"` : '') + (refused ? ` [page mentions: ${refused}]` : '');
      try {
        await res.body?.cancel();
      } catch {
        /* consumed */
      }
    }
    out.authorizePage = note;
  } catch (err) {
    out.authorizePage = `error: ${String(err?.message ?? err).slice(0, 80)}`;
  }
  return out;
}

async function probe(candidate) {
  const tried = [];
  for (const url of candidate.urls) {
    const row = await probeUrl(url, candidate.scope, candidate.redirect);
    tried.push(row);
    // The first URL that answers with a usable sign-in wins; keep trying variants otherwise.
    if (row.reachable && row.status !== 404 && (row.registration || row.status === 401)) break;
  }
  const best =
    // A 404 can still advertise a registration endpoint (PayPal's /http did), so it never wins.
    tried.find((r) => r.registration && r.status !== 404) ??
    tried.find((r) => r.registration) ??
    tried.find((r) => r.reachable && r.status === 401) ??
    tried.find((r) => r.reachable && r.status !== 404) ??
    tried[0];
  return { name: candidate.name, best, tried };
}

function verdict(r) {
  if (!r.reachable) return 'unreachable';
  if (r.registered && r.registered !== 'yes') return 'registration refused';
  if (r.registration && r.pkceS256) return 'DCR + PKCE';
  if (r.registration) return 'DCR, no S256 listed';
  if (r.authServer) return 'OAuth, no DCR';
  if (r.status === 401 || r.status === 403) return 'token only';
  return `HTTP ${r.status}`;
}

const results = [];
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).toLowerCase().split(',').filter(Boolean);
for (const candidate of CANDIDATES) {
  if (only.length && !only.some((o) => candidate.name.toLowerCase().startsWith(o))) continue;
  results.push(await probe(candidate));
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ probedAt: new Date().toISOString(), results }, null, 2));
} else {
  console.log(`Probed ${new Date().toISOString()}\n`);
  console.log(markdownTable(results));
}

/** The table docs/connector-probe.md carries. Exported for re-rendering a saved --json run. */
export function markdownTable(rows) {
  const out = [
    '| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | CIMD advertised | Registers (--register) | Authorization page | Verdict |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const { name, best: r } of rows) {
    out.push(
      `| ${name} | ${r.url} | ${r.reachable ? `${r.status}${r.wwwAuthenticate ? ' + WWW-Authenticate' : ''}` : 'no answer'} | ${r.authServer ?? '—'} | ${r.registration ? 'yes' : 'no'} | ${r.pkceS256 ? 'yes' : 'no'} | ${r.cimd ? 'yes' : 'no'} | ${r.registered ?? '—'} | ${(r.authorizePage ?? '—').replace(/\|/g, '/')} | ${verdict(r)}${r.note ? ` — ${r.note}` : ''} |`,
    );
  }
  return out.join('\n');
}
