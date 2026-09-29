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

async function probeUrl(url) {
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
    if (!row.scopes && asm.scopes_supported) row.scopes = asm.scopes_supported;
  } else if (!row.note) {
    row.note = 'no authorization-server metadata';
  }
  if (REGISTER && asm?.registration_endpoint) {
    Object.assign(row, await tryRegister(row.authServer.replace(/ \(fallback.*$/, ''), asm, prm, url));
  }
  return row;
}

/** Register as the app would, then see where the authorization URL leads. */
async function tryRegister(authServerUrl, metadata, prm, serverUrl) {
  const out = { registered: null, authorizePage: null };
  let client;
  try {
    client = await registerClient(authServerUrl, {
      metadata,
      clientMetadata: {
        client_name: 'Lobstack',
        redirect_uris: [REDIRECT],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      },
      scope: prm?.scopes_supported?.join(' '),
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
      redirectUrl: REDIRECT,
      scope: prm?.scopes_supported?.join(' '),
      state: 'probe',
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
      if (next.href.startsWith(REDIRECT)) {
        note = `redirected back with error=${next.searchParams.get('error') ?? '?'} ${next.searchParams.get('error_description') ?? ''}`.trim();
        break;
      }
      at = next;
    }
    if (!note) {
      const body = res.status === 200 ? (await res.text()).slice(0, 20000) : '';
      const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)?.[1]?.trim() ?? '';
      const refused = /not (allowed|approved|authori[sz]ed)|invalid[_ ]client|unauthori[sz]ed[_ ]client|error/i.exec(body.replace(/<script[\s\S]*?<\/script>/gi, ''))?.[0];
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
    const row = await probeUrl(url);
    tried.push(row);
    // The first URL that answers with a usable sign-in wins; keep trying variants otherwise.
    if (row.reachable && row.status !== 404 && (row.registration || row.status === 401)) break;
  }
  const best =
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
    '| Service | URL | Unauthenticated POST | Authorization server | DCR advertised | PKCE S256 | Registers (--register) | Authorization page | Verdict |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const { name, best: r } of rows) {
    out.push(
      `| ${name} | ${r.url} | ${r.reachable ? `${r.status}${r.wwwAuthenticate ? ' + WWW-Authenticate' : ''}` : 'no answer'} | ${r.authServer ?? '—'} | ${r.registration ? 'yes' : 'no'} | ${r.pkceS256 ? 'yes' : 'no'} | ${r.registered ?? '—'} | ${(r.authorizePage ?? '—').replace(/\|/g, '/')} | ${verdict(r)}${r.note ? ` — ${r.note}` : ''} |`,
    );
  }
  return out.join('\n');
}
