#!/usr/bin/env node
/**
 * Is every app's log-in still there? Run each night (.github/workflows/nightly-logins.yml).
 *
 *   node scripts/check-logins.mjs                    # every app with a Log In button
 *   node scripts/check-logins.mjs --only=trello,neon
 *   node scripts/check-logins.mjs --out=logins.json
 *
 * On 2026-12-30 two apps in the Store could not be logged in to. Hootsuite
 * turned every new app away, and Read AI sent people to an address where
 * nothing answers. Both were found by hand. A company changes these on its own
 * day, and the first to notice should not be somebody pressing Log In.
 *
 * It walks the way the app does (server connectors/mcpAuth.ts), and stops
 * before the first thing that would leave something behind:
 *
 *   1. the app's own address answers
 *   2. it says where people log in, over https, and that new apps may register
 *      there with the kind of proof Lobstack uses
 *   3. the desk that registers apps is open. It is handed a form that can't be
 *      read, so nothing is registered with anybody, night after night. A desk
 *      that is open says the form is wrong. One that is shut says no.
 *   4. the log-in page answers, and so does each address it passes people on
 *      to. It is asked as an app it has never heard of.
 *
 * What it can't see: a page that only breaks for an app that is registered, or
 * after somebody logs in. `probe-mcp-servers.mjs --register` looks further, by
 * hand. Two apps marked "coming soon" for a fault it can see are asked too, so
 * it says when one is mended.
 */
import { writeFileSync } from 'node:fs';
import { register } from 'tsx/esm/api';
import {
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  extractWWWAuthenticateParams,
} from '@modelcontextprotocol/sdk/client/auth.js';

register();
const { CONNECTOR_CATALOG } = await import('../packages/server/src/connectors/catalog.ts');

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const only = arg('only')?.split(',');
const LIMIT_MS = 20_000;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const ask = (url, init = {}) => fetch(url, { ...init, headers: { 'user-agent': 'Lobstack log-in check (+https://github.com/Lobstack-ai/app)', ...init.headers }, signal: AbortSignal.timeout(LIMIT_MS) });
const drop = (res) => res.body?.cancel().catch(() => undefined);
class Broken extends Error {}
const reached = async (what, url, init) => {
  try {
    return await ask(url, init);
  } catch (err) {
    /* More cookies than Node reads by itself. A page that sends those is there. */
    if (err?.cause?.code === 'UND_ERR_HEADERS_OVERFLOW') return new Response(null, { status: 200 });
    throw new Broken(`${what} (${new URL(url).host}) ${err?.name === 'TimeoutError' ? 'never answered' : `can’t be reached: ${err?.cause?.code ?? err?.message}`}`);
  }
};

const HELLO = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'lobstack-check', version: '0' } } });

/** Their log-in goes through lobstack.ai, which holds the one secret they ask for (server connectors/signIn.ts). */
const OURS = 'https://www.lobstack.ai/api/oauth/providers';
const THROUGH_US = new Set(['github', 'slack', 'canva']);
async function through(app) {
  const res = await reached('Our own log-in page', OURS);
  const { providers = [] } = await res.json().catch(() => ({}));
  if (!providers.includes(app.kind)) throw new Broken('lobstack.ai no longer offers its log-in');
  return 'offered by lobstack.ai';
}

async function look(app) {
  if (app.page) return plan(app);
  if (THROUGH_US.has(app.kind)) return through(app);
  const door = await reached('Its address', app.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, body: HELLO });
  drop(door);
  if (door.status === 404 || door.status === 410 || door.status >= 500) throw new Broken(`Its address answers ${door.status}`);

  const { resourceMetadataUrl } = extractWWWAuthenticateParams(door);
  const about = await discoverOAuthProtectedResourceMetadata(app.url, resourceMetadataUrl ? { resourceMetadataUrl } : {}, ask).catch(() => null);
  const at = about?.authorization_servers?.[0] ?? new URL('/', app.url).href;
  const desk = await discoverAuthorizationServerMetadata(at, { fetchFn: ask }).catch(() => null);
  if (!desk) throw new Broken(`It no longer says where to log in (${new URL(at).host})`);
  /* An app that reads who we are at an address has no desk to ask. It says so, and our page has to be there. */
  const reads = Boolean(app.clientDoc);
  if (reads && !desk.client_id_metadata_document_supported) throw new Broken('It no longer reads who an app is at an address');
  if (!reads && !desk.registration_endpoint) throw new Broken('It no longer lets new apps register');
  if (desk.code_challenge_methods_supported && !desk.code_challenge_methods_supported.includes('S256')) throw new Broken('It no longer lists the kind of proof Lobstack uses');
  if (new URL(desk.authorization_endpoint).protocol !== 'https:') throw new Broken('Its log-in page isn’t secure');

  const us = 'https://www.lobstack.ai/oauth/client-metadata.json';
  const form = reads ? await reached('Our own description', us) : await reached('The desk that registers apps', desk.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: '{' });
  drop(form);
  /* A 500 is a desk that fell over the form it was handed (Jotform's says 502), which takes a desk. */
  if (reads && !form.ok) throw new Broken(`Our own description answers ${form.status}`);
  if ([401, 403, 404, 405, 410].includes(form.status)) throw new Broken(`It turns new apps away: ${form.status}`);

  const page = new URL(desk.authorization_endpoint);
  const back = app.redirect === 'https' ? 'https://www.lobstack.ai/oauth/mcp/callback' : 'http://127.0.0.1:8787/oauth/mcp/callback';
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: reads ? us : 'lobstack-nightly-check', redirect_uri: back, code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256', state: 'p'.repeat(43), resource: about?.resource ?? app.url })) page.searchParams.set(k, v);
  let on = page;
  let res;
  for (let hop = 0; hop < 6; hop += 1) {
    res = await reached(hop ? 'Its log-in passes people on to an address that' : 'Its log-in page', on.href, { redirect: 'manual' });
    const next = res.headers.get('location');
    if (!next || res.status < 300 || res.status >= 400) break;
    const to = new URL(next, on);
    if (to.href.startsWith(back)) break;
    on = to;
  }
  /* "I don't know that app" is an answer, whatever number it comes with (Contentful's is 500, and so is Atlassian's some of the time). */
  const knows = res.status >= 400 && /client/i.test((await res.text().catch(() => '')).slice(0, 5_000));
  drop(res);
  if (!knows && [404, 410, 502, 503, 504].includes(res.status)) throw new Broken(`Its log-in page answers ${res.status} (${on.host})`);
  return `${reads ? 'reads our description' : `desk ${form.status}`}, page ${res.status} at ${on.host}`;
}

/** Three tries, minutes apart in the night run: a company restarting something is not news. */
const PAUSE_MS = Number(arg('pause') ?? 5) * 1000;
async function check(app) {
  let why = '';
  for (let tried = 0; tried < 3; tried += 1) {
    if (tried) await wait(PAUSE_MS * tried);
    try {
      return { kind: app.kind, name: app.label, offered: app.status === 'available', ok: true, said: await look(app) };
    } catch (err) {
      why = err instanceof Broken ? err.message : `The check itself stopped: ${err?.message ?? err}`;
    }
  }
  return { kind: app.kind, name: app.label, offered: app.status === 'available', ok: false, said: why };
}

/** The two plans with a page of their own on the web. The others' come out of their programs (plan-logins.mjs). */
const PLAN_PAGES = [
  { kind: 'plan:openrouter', label: 'OpenRouter', status: 'available', page: 'https://openrouter.ai/auth?callback_url=http%3A%2F%2F127.0.0.1%3A8787%2F&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256' },
  { kind: 'plan:huggingface', label: 'Hugging Face', status: 'available', page: 'https://huggingface.co/login' },
];
async function plan(app) {
  const res = await reached('Its log-in page', app.page);
  drop(res);
  if (res.status !== 200) throw new Broken(`Its log-in page answers ${res.status}`);
  return `page 200 at ${new URL(app.page).host}`;
}

/** Marked coming soon for a fault this can see for itself, so it can see that go away too. */
const WATCHED = new Set(['hootsuite', 'read-ai']);
/** Each of Zendesk's customers has an address of its own. Its own help desk stands for them. */
const EXAMPLE = { zendesk: 'support' };
const apps = CONNECTOR_CATALOG.filter((c) => (THROUGH_US.has(c.kind) || (c.auth === 'signin' && c.url)) && (c.status === 'available' || WATCHED.has(c.kind)) && (!only || only.includes(c.kind)))
  .map((c) => (EXAMPLE[c.kind] ? { ...c, url: c.url.replace(/\{\w+\}/, EXAMPLE[c.kind]) } : c));
const results = [];
const queue = [...apps, ...PLAN_PAGES.filter((p) => !only || only.includes(p.kind))];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    for (let app = queue.shift(); app; app = queue.shift()) results.push(await check(app));
  }),
);
results.sort((a, b) => a.name.localeCompare(b.name));
const broken = results.filter((r) => r.offered && !r.ok);
const mended = results.filter((r) => !r.offered && r.ok);
for (const r of results) console.log(`${r.ok ? 'ok  ' : r.offered ? 'FAIL' : 'wait'} ${r.name}: ${r.said}`);
console.log(`\n${results.filter((r) => r.offered && r.ok).length} of ${results.filter((r) => r.offered).length} log-ins are there, as far as this can see.`);
if (mended.length) console.log(`May be working again, and still marked coming soon: ${mended.map((r) => r.name).join(', ')}`);
if (arg('out')) writeFileSync(arg('out'), JSON.stringify({ at: new Date().toISOString(), broken, mended, results }, null, 2));
process.exit(broken.length ? 1 : 0);
