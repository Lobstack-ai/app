/**
 * The Privacy Report. Every number is a count of rows already on this
 * computer: the request ledger, the tool calls and the desktop audit. What
 * nothing recorded is not claimed.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Id, LeftRow, PrivacyReport } from '@harness/core';
import type { Store } from '@harness/store';

/** The one switch, kept with the person's own things and not a workspace. */
export class PrivacySettings {
  private on = false;

  constructor(private readonly file: string | null) {
    if (!file) return;
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return;
    }
    try {
      this.on = (JSON.parse(text) as { modelsStayHere?: unknown }).modelsStayHere === true;
    } catch {
      /* The file is there and damaged. Taken as on: that leaks nothing, and the switch shows it. */
      this.on = true;
    }
  }

  get modelsStayHere(): boolean {
    return this.on;
  }
  set modelsStayHere(on: boolean) {
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const part = `${this.file}.part`;
      writeFileSync(part, JSON.stringify({ modelsStayHere: on }), { mode: 0o600 });
      renameSync(part, this.file);
    }
    this.on = on;
  }
}

const WEB = /(^|_)(web|fetch|browse|navigate|url)(_|$)/;

/** The site a call opened, or null when it named none. */
export function siteOf(argsJson: string): string | null {
  let url: unknown;
  try {
    url = (JSON.parse(argsJson) as { url?: unknown } | null)?.url;
  } catch {
    return null;
  }
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.replace(/^www\./, '') : null;
  } catch {
    return null;
  }
}

/** Midnight this morning by this computer's clock. */
export const todayStart = (now = new Date()): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate());

export function privacyReport(store: Store, opts: { modelsStayHere: boolean; modelsAreHere: boolean; modelName: (id: string) => string; appName: (server: string) => string; now?: Date }): PrivacyReport {
  const since = todayStart(opts.now).toISOString();
  const left: LeftRow[] = store.usage.elsewhereSince(since).map((m) => ({
    at: m.at,
    botId: m.botId,
    runId: m.runId,
    kind: 'model',
    where: opts.modelName(m.model),
    times: m.requests,
    tokens: m.tokensIn,
  }));

  /* One row for each place a run went, not one for each call. Newest first already, so the first seen is the latest. */
  const places = new Map<string, LeftRow>();
  const sites = new Map<Id, Set<string>>();
  for (const c of store.toolCalls.outsideSince(since)) {
    const web = c.server === 'browser' || (c.server === 'builtin' && WEB.test(c.tool));
    if (c.server === 'builtin' && !web) continue;
    const site = web ? siteOf(c.argsJson) : null;
    /* A click or a read on a page that is already open went nowhere new. */
    if (web && !site && !/search/.test(c.tool)) continue;
    const where = site ?? (web ? 'Web search' : opts.appName(c.server));
    if (site) sites.set(c.botId, (sites.get(c.botId) ?? new Set()).add(site));
    const key = `${c.runId} ${where}`;
    const had = places.get(key);
    if (had) had.times += 1;
    else places.set(key, { at: c.at, botId: c.botId, runId: c.runId, kind: web ? 'site' : 'app', where, times: 1, tokens: null });
  }
  left.push(...places.values());
  left.sort((a, b) => b.at.localeCompare(a.at));

  const grants = store.folderGrants.list();
  const notes = store.memory.list({ scope: 'bot' });
  return {
    since,
    left,
    agents: store.bots.list().map((b) => ({
      botId: b.id,
      folders: grants.filter((g) => g.botId === b.id).length,
      sites: sites.get(b.id)?.size ?? 0,
      notes: notes.filter((n) => n.scopeId === b.id).length,
    })),
    folders: new Set(grants.map((g) => g.path)).size,
    sites: new Set([...sites.values()].flatMap((s) => [...s])).size,
    screen: store.computerActions.countSince(since),
    modelsStayHere: opts.modelsStayHere,
    modelsAreHere: opts.modelsAreHere,
  };
}
