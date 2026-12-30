/**
 * Hugging Face: its own log in for apps, for the models it serves
 * (Inference Providers). As documented at huggingface.co/docs/hub/oauth.
 *
 * WHO WE SAY WE ARE. Hugging Face lets an app name itself with the address of
 * a small public file about it, instead of being signed up there
 * (`client_id_metadata_document_supported`). Ours is on lobstack.ai. If that
 * file isn't there, there is no page to log in on, and a key does the same
 * job: `huggingFaceCan` is asked first, so nobody is sent to an error.
 *
 * What comes back can only ask models for answers (`inference-api`) and see
 * the account's name. It runs out, and is changed for a new one before it does.
 */

import { askOnPage } from './pageLogin.js';
import type { SellerKey } from './keys.js';

export const HUGGING_FACE = 'https://huggingface.co';
export const CLIENT_ID = 'https://www.lobstack.ai/.well-known/oauth-cimd';
const SCOPES = 'openid profile inference-api';
/** Its answers without a time on them are taken to last this long: eight hours, less than any it documents. */
const LASTS_MS = 8 * 60 * 60_000;

export interface HfLogin {
  key: string;
  login: NonNullable<SellerKey['login']>;
}

export class LoggedOut extends Error {}

/** Is the file that says who we are where Hugging Face will look for it? */
export async function huggingFaceCan(f: typeof fetch): Promise<boolean> {
  try {
    const res = await f(CLIENT_ID, { redirect: 'error', signal: AbortSignal.timeout(8_000) });
    return res.ok && ((await res.json()) as { client_id?: unknown }).client_id === CLIENT_ID;
  } catch {
    return false;
  }
}

async function token(body: Record<string, string>, f: typeof fetch, now: number): Promise<HfLogin> {
  const res = await f(`${HUGGING_FACE}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...body }),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 400 || res.status === 401) throw new LoggedOut(`Hugging Face wouldn’t give Lobstack a key (${res.status}). Log in again.`);
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status}. Try again in a minute.`);
  return keyFrom(await res.json(), now);
}

function keyFrom(body: unknown, now: number): HfLogin {
  const j = body as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
  if (typeof j.access_token !== 'string' || !j.access_token) throw new Error('Hugging Face gave no key. Start again.');
  const lasts = typeof j.expires_in === 'number' && j.expires_in > 0 ? j.expires_in * 1000 : LASTS_MS;
  return { key: j.access_token, login: { refresh: typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : null, until: now + lasts, lasts } };
}

export async function huggingFaceLogin(o: { signal: AbortSignal; onUrl: (url: string) => void; fetchImpl: typeof fetch; now: () => number }): Promise<HfLogin> {
  const { code, verifier, redirect } = await askOnPage({
    name: 'Hugging Face',
    path: '/huggingface',
    host: '127.0.0.1',
    signal: o.signal,
    onUrl: o.onUrl,
    url: (at) => {
      const u = new URL(`${HUGGING_FACE}/oauth/authorize`);
      for (const [k, v] of Object.entries({ client_id: CLIENT_ID, redirect_uri: at.redirect, response_type: 'code', scope: SCOPES, state: at.state, code_challenge: at.challenge, code_challenge_method: 'S256' })) u.searchParams.set(k, v);
      return u;
    },
  });
  return token({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }, o.fetchImpl, o.now());
}

/**
 * The same from another computer: a code to type on Hugging Face's page. It is
 * good for five minutes, so a new one comes when it runs out.
 */
export async function huggingFaceCode(o: { signal: AbortSignal; onCode: (url: string, code: string) => void; fetchImpl: typeof fetch; now: () => number; wait?: (ms: number) => Promise<void> }): Promise<HfLogin> {
  const wait = o.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms).unref()));
  const post = (path: string, body: Record<string, string>): Promise<Response> =>
    o.fetchImpl(`${HUGGING_FACE}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams({ client_id: CLIENT_ID, ...body }), redirect: 'error', signal: AbortSignal.timeout(30_000) });
  for (let codes = 0; codes < 3 && !o.signal.aborted; codes += 1) {
    const res = await post('/oauth/device', { scope: SCOPES });
    const d = (res.ok ? await res.json() : {}) as { device_code?: unknown; user_code?: unknown; verification_uri?: unknown; expires_in?: unknown; interval?: unknown };
    const url = String(d.verification_uri ?? '');
    if (typeof d.device_code !== 'string' || typeof d.user_code !== 'string' || !/^https:\/\/(?:hf\.co|huggingface\.co)\//.test(url)) throw new Error(`Hugging Face gave no code (${res.status}). Try again in a minute.`);
    o.onCode(url, d.user_code);
    const until = o.now() + (typeof d.expires_in === 'number' ? d.expires_in : 300) * 1000;
    let every = (typeof d.interval === 'number' && d.interval > 0 ? d.interval : 5) * 1000;
    while (o.now() < until && !o.signal.aborted) {
      await wait(every);
      if (o.signal.aborted) break;
      const r = await post('/oauth/token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: d.device_code });
      if (r.ok) return keyFrom(await r.json(), o.now());
      const why = ((await r.json().catch(() => ({}))) as { error?: unknown }).error;
      if (why === 'authorization_pending') continue;
      if (why === 'slow_down') every += 5000;
      else if (why === 'access_denied') throw new Error('Hugging Face wasn’t allowed.');
      else if (why === 'expired_token') break;
      else throw new Error(`Hugging Face wouldn’t give Lobstack a key (${r.status}). Start again.`);
    }
  }
  throw new Error(o.signal.aborted ? 'Cancelled.' : 'Hugging Face didn’t hear back in time. Start again.');
}

/** A new key for one that is running out. Throws `LoggedOut` when the person has to log in again. */
export async function huggingFaceAgain(refresh: string, f: typeof fetch, now: number): Promise<HfLogin> {
  const next = await token({ grant_type: 'refresh_token', refresh_token: refresh }, f, now);
  /* It may keep the same one. */
  return { ...next, login: { ...next.login, refresh: next.login.refresh ?? refresh } };
}

/** Whose key it is and which plan they have. Null when Hugging Face doesn't know it. */
export async function huggingFaceWho(key: string, f: typeof fetch): Promise<{ account: string | null; planName: string | null } | null> {
  const res = await f(`${HUGGING_FACE}/api/whoami-v2`, { headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new Error(`Hugging Face answered ${res.status}.`);
  const j = (await res.json()) as { name?: unknown; isPro?: unknown };
  return { account: typeof j.name === 'string' ? j.name.slice(0, 100) : null, planName: j.isPro === true ? 'PRO' : j.isPro === false ? 'Free' : null };
}

/** Tell Hugging Face the key is finished with. */
export async function huggingFaceOut(key: string, f: typeof fetch): Promise<void> {
  await f(`${HUGGING_FACE}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: CLIENT_ID, token: key }), redirect: 'error', signal: AbortSignal.timeout(15_000) });
}
