/**
 * Every browser of the person's own: one for each profile, of which one is in
 * the Browser window, and one for each site they gave a window of its own.
 * Each is a Chromium with a folder of its own (webBrowser.ts), so a site in
 * its own window is logged in there and nowhere else.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCodes, ProtocolError, WEB_PROFILES, type Caller, type SavedLogin, type WebApp, type WebDownload, type WebFrame, type WebProfile, type WebState } from '@harness/core';
import { parseLoginSite, siteMatchesPage } from '@harness/browser/login-site';
import type { LoginVault } from './logins.js';
import { WebBrowser, type WebBrowserOptions, type WebVault } from './webBrowser.js';

/** A window of its own that is closed gives its memory back sooner than the Browser does. */
const APP_SLEEP_MS = 3 * 60_000;
const APPS_MAX = 60;

/** Whether a login is for a page. `www.` is the same site: people leave it out, and a site puts it back. */
export function loginIsFor(login: Pick<SavedLogin, 'site' | 'includeSubdomains'>, url: string): boolean {
  const site = parseLoginSite(login.site);
  if (!site.ok) return false;
  if (siteMatchesPage(site.site, login.includeSubdomains, url).ok) return true;
  const bare = (host: string): string => host.replace(/^www\./, '');
  try {
    const page = new URL(url);
    if (bare(page.hostname) !== bare(site.site.host)) return false;
    page.hostname = site.site.host;
    return siteMatchesPage(site.site, false, page.href).ok;
  } catch {
    return false;
  }
}

/** The saved logins, as the person's browser may use them. `who` is the owner: nobody else gets as far as asking. */
export function vaultFor(logins: LoginVault, who: () => Caller | null): WebVault {
  const matching = (url: string): SavedLogin[] => logins.list(who()).filter((l) => loginIsFor(l, url));
  return {
    matching,
    known: async (url, username, password) => {
      if (!parseLoginSite(url).ok || password.length < 4) return 'no';
      const same = matching(url).find((l) => l.username.toLowerCase() === username.toLowerCase());
      if (!same) return 'new';
      return (await logins.secret(same.id)) === password ? 'same' : 'changed';
    },
    save: async (url, username, password) => {
      const same = matching(url).find((l) => l.username.toLowerCase() === username.toLowerCase());
      await logins.save(who(), same ? { id: same.id, site: same.site, username: same.username, password, includeSubdomains: same.includeSubdomains, allowUnattended: same.allowUnattended } : { site: url, username, password });
    },
    open: async (id, url) => {
      const login = matching(url).find((l) => l.id === id);
      if (!login) throw new ProtocolError(ErrorCodes.FORBIDDEN, 'That login is for another site, so it stays out of this page');
      const password = await logins.secret(id);
      if (!password) throw new ProtocolError(ErrorCodes.CONFLICT, 'That password can’t be read any more. Type it again in Passwords');
      logins.touch(id);
      return { username: login.username, password };
    },
  };
}

export interface WebBrowsersOptions extends Omit<WebBrowserOptions, 'dir' | 'profile' | 'home' | 'vault'> {
  dataDir: string;
  /** Asked for when it is needed: the logins are opened after this is. */
  logins?: () => LoginVault;
}

export class WebBrowsers {
  private readonly open = new Map<string, WebBrowser>();
  private profile: WebProfile = 'Work';
  private all: WebApp[] = [];
  /** The owner, as the last call named them. */
  caller: Caller | null = null;
  private readonly file: string;

  constructor(private readonly opts: WebBrowsersOptions) {
    this.file = join(opts.dataDir, 'web-windows.json');
    try {
      const got = JSON.parse(readFileSync(this.file, 'utf8')) as { profile?: WebProfile; apps?: WebApp[] };
      if (got.profile && WEB_PROFILES.includes(got.profile)) this.profile = got.profile;
      if (Array.isArray(got.apps)) this.all = got.apps.filter((a) => typeof a?.id === 'string' && /^[a-z0-9-]{1,60}$/.test(a.id) && /^https?:/i.test(a.url));
    } catch {
      /* the first time */
    }
  }

  private save(): void {
    mkdirSync(this.opts.dataDir, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ profile: this.profile, apps: this.all }), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  private make(key: string, dir: string, more: Partial<WebBrowserOptions>): WebBrowser {
    let w = this.open.get(key);
    if (!w) {
      const { dataDir, logins, ...rest } = this.opts;
      w = new WebBrowser({ ...rest, dir: join(dataDir, dir), ...(logins ? { vault: vaultFor(logins(), () => this.caller) } : {}), ...more });
      this.open.set(key, w);
    }
    return w;
  }

  /** The one in the Browser window, or the one behind `app:<id>`. */
  of(which?: unknown): WebBrowser {
    if (which === undefined || which === '') return this.make(this.profile, this.profile === 'Work' ? 'web' : 'web-personal', { profile: this.profile });
    const id = typeof which === 'string' && which.startsWith('app:') ? which.slice(4) : '';
    const app = this.all.find((a) => a.id === id);
    if (!app) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That app isn’t on this computer any more');
    return this.make(`app:${id}`, join('web-apps', id), { home: app.url, sleepMs: this.opts.sleepMs ?? APP_SLEEP_MS });
  }

  /** The next thing to draw. When the profile changed while a window waited, it is answered from the new one. */
  async next(which: unknown, seen: { rev?: number; frame?: number; pictures?: boolean }): Promise<{ state: WebState | null; frame: WebFrame | null }> {
    const w = this.of(which);
    const out = await w.next(seen);
    return this.of(which) === w ? out : this.of(which).next({ ...seen, rev: 0, frame: 0 });
  }

  use(profile: unknown): void {
    if (!WEB_PROFILES.includes(profile as WebProfile)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Work or Personal');
    if (profile === this.profile) return;
    const was = this.of();
    this.profile = profile as WebProfile;
    this.save();
    was.nudgeWaiters();
  }

  /** A file an agent downloaded, once the person said yes, goes in the same list as theirs. */
  brought(d: WebDownload): void {
    this.of().brought(d);
  }

  /** A tab as pages, whichever window it is in. */
  async paper(tab: string): Promise<{ name: string; pdf: Buffer }> {
    const w = [...this.open.values()].find((x) => x.state().tabs.some((t) => t.id === tab)) ?? this.of();
    return w.paper(tab);
  }
  /** Bookmarks brought from another browser, into the one in use. */
  addMarks(list: ReadonlyArray<{ name: string; url: string }>): void {
    this.of().addMarks(list);
  }

  apps(): WebApp[] {
    return this.all;
  }
  addApp(a: { id?: string; name?: string; url?: string; icon?: string | null }): void {
    let url: URL;
    try {
      url = new URL(String(a.url));
    } catch {
      throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'That isn’t a web address');
    }
    if (!/^https?:$/.test(url.protocol)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Only a web page can have a window of its own');
    const id = (a.id ?? url.host).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'site';
    const icon = typeof a.icon === 'string' && /^data:image\//.test(a.icon) && a.icon.length < 100_000 ? a.icon : null;
    const app: WebApp = { id, name: (a.name ?? '').trim().slice(0, 60) || url.host, url: url.href, icon };
    const at = this.all.findIndex((x) => x.id === id);
    if (at >= 0) this.all[at] = app;
    else if (this.all.length >= APPS_MAX) throw new ProtocolError(ErrorCodes.CONFLICT, `${APPS_MAX} sites is as many as can have a window`);
    else this.all.push(app);
    this.save();
  }
  /** Taken off this computer, with its log-in and everything else it kept. */
  async removeApp(id: unknown): Promise<void> {
    const app = this.all.find((a) => a.id === id);
    if (!app) return;
    await this.open.get(`app:${app.id}`)?.close();
    this.open.delete(`app:${app.id}`);
    this.all = this.all.filter((a) => a !== app);
    this.save();
    const dir = join(this.opts.dataDir, 'web-apps', app.id);
    if (existsSync(dir)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  async close(): Promise<void> {
    await Promise.all([...this.open.values()].map((w) => w.close().catch(() => undefined)));
  }
}
