import { useEffect, useMemo, useState } from 'react';
import { snippetParts } from '@harness/core';
import type { CalendarEvent, FileHit, HistoryHit, LedgerRun, MailRow, MethodResults, MoneyRates, SavedLogin } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { copyText } from '../../lib/clipboard.js';
import { appItems, isAdded, matchesSearch, skillItems, type AppsItem } from '../../lib/appsCatalog.js';
import { fuzzyScore } from '../../lib/fuzzy.js';
import { messageEntries } from '../../components/CommandPalette.js';
import { calendarAt, startsAt } from '../agenda.js';
import { doing } from '../agentsNow.js';
import { DESK_APPS, type DeskApp } from '../apps.js';
import { openFile } from '../openFile.js';
import { PAGES, type PageId } from '../os/settings/pages.js';
import { command } from '../shell/command.js';
import { goSettings } from '../shell/goSettings.js';
import { startTimer } from '../timers.js';
import { askWindow } from '../windowAsk.js';
import { answerTo, moneyAsked, type Answer } from './answer.js';
import { says, type Found } from './rank.js';

/** Everything the search box can find, from where each thing really is. */
export interface Hit extends Found {
  go: () => void;
  answer?: Answer;
  file?: FileHit;
  mail?: FoundMail;
  event?: CalendarEvent;
  run?: LedgerRun;
  botId?: string;
  app?: DeskApp;
  store?: AppsItem;
  page?: PageId | 'login';
}

const DAY = 86_400_000;
const when = (iso: string): string => {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / DAY);
  if (days === 0) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
export const eventWhen = (e: CalendarEvent): string => {
  const d = startsAt(e);
  const day = d.toDateString() === new Date().toDateString() ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return e.allDay ? `${day}, all day` : `${day}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};
export const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export type FoundMail = MailRow & { accountId: string };
interface Asked {
  q: string;
  files: FileHit[];
  mail: FoundMail[];
  words: HistoryHit[];
}
const NONE: Asked = { q: '', files: [], mail: [], words: [] };

export function useFound(open: boolean, query: string): { all: Hit[]; busy: boolean } {
  const state = useAppState();
  const actions = useActions();
  const q = query.trim();
  const ask = actions.transport;
  const [got, setGot] = useState<Asked>(NONE);
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [runs, setRuns] = useState<LedgerRun[]>([]);
  const [logins, setLogins] = useState<SavedLogin[]>([]);
  const [skills, setSkills] = useState<MethodResults['skill.library']>([]);
  const [rates, setRates] = useState<MoneyRates | null>(null);

  /* Read once when the box opens: they are here already and small. */
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    void actions.refreshCatalog();
    void actions.skillLibrary().then((l) => live && l && setSkills(l));
    const from = new Date(Date.now() - 60 * DAY).toISOString();
    const to = new Date(Date.now() + 366 * DAY).toISOString();
    ask.request('calendar.events', { from, to }).then((r) => live && setEvents(r.events), () => undefined);
    ask.request('runs.ledger', { limit: 500 }).then((r) => live && setRuns(r.runs), () => undefined);
    ask.request('login.list', {}).then((r) => live && setLogins(r), () => undefined);
    return () => {
      live = false;
    };
  }, [open, actions, ask]);

  /* Asked as you type, and only the newest answer counts. Mail is searched where it is kept, so it comes last. */
  useEffect(() => {
    if (!open || q.length < 2) {
      setGot(NONE);
      setBusy(false);
      return undefined;
    }
    let live = true;
    setBusy(true);
    const put = (part: Partial<Asked>): void => {
      if (live) setGot((had) => ({ ...(had.q === q ? had : { ...NONE, q }), ...part }));
    };
    const t = setTimeout(() => {
      const files = ask.request('files.search', { query: q, limit: 60 }).then((r) => put({ files: r.hits }), () => put({}));
      const words = q.length < 3 ? undefined : ask.request('history.search', { query: q, limit: 12 }).then((r) => put({ words: r.hits }), () => undefined);
      const mail = ask.request('mail.accounts', {}).then(async ({ accounts }) => {
        const pages = await Promise.all(accounts.map((a) => ask.request('mail.list', { accountId: a.id, box: 'inbox', query: q }).then((r) => r.rows.map((row) => ({ ...row, accountId: a.id })), (): FoundMail[] => [])));
        put({ mail: pages.flat().sort((a, b) => b.at.localeCompare(a.at)) });
      }, () => undefined);
      void Promise.allSettled([files, words, mail]).then(() => live && setBusy(false));
    }, 160);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [open, q, ask]);

  const wantsMoney = open && moneyAsked(q) !== null;
  useEffect(() => {
    if (!wantsMoney || rates) return undefined;
    let live = true;
    ask.request('money.rates', {}).then((r) => live && setRates(r.list), () => undefined);
    return () => {
      live = false;
    };
  }, [wantsMoney, rates, ask]);

  const bots = state.bots;
  const all = useMemo<Hit[]>(() => {
    if (!open || !q) return [];
    const out: Hit[] = [];
    const answer = answerTo(q, { rates });
    if (answer)
      out.push({
        id: 'answer',
        group: 'Answer',
        name: answer.title ?? answer.answer,
        note: answer.note,
        answer,
        go: () => {
          if (answer.timer) startTimer(answer.timer.seconds, answer.timer.name);
          else void copyText(answer.copy ?? answer.answer).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? `${answer.answer} copied` : 'Couldn’t copy it. Select it and copy'));
        },
      });
    const score = (name: string, words: string): number => fuzzyScore(q, name, words, []);
    for (const a of DESK_APPS.filter((a) => !a.quiet).map((app) => ({ app, s: score(app.name, app.note) })).filter((x) => x.s > 0 && (says(x.app.name, q) || x.s >= 30)).sort((x, y) => y.s - x.s)) out.push({ id: `app:${a.app.id}`, group: 'Apps', name: a.app.name, note: 'On this computer', app: a.app, go: () => command(`open:${a.app.id}`) });
    const store: AppsItem[] = [...appItems(state.catalog, state.connectors), ...skillItems(skills, state.skills)];
    for (const x of store.filter((i) => matchesSearch(i, q)).sort((a, b) => Number(isAdded(b)) - Number(isAdded(a)) || Number(says(b.name, q)) - Number(says(a.name, q))).slice(0, 12)) {
      out.push({
        id: `store:${x.type}:${x.key}`,
        group: 'Apps',
        name: x.name,
        note: `${isAdded(x) ? 'Installed' : 'In the Store'} · ${x.type === 'app' ? x.entry.blurb : x.description}`,
        store: x,
        ...(says(x.name, q) ? {} : { weak: true }),
        go: () =>
          actions.store.openApps({
            filter: 'all',
            ...(x.type === 'app' ? (x.connectorId ? { page: { kind: 'app', connectorId: x.connectorId } } : { sheet: { kind: 'add', connectorKind: x.key } }) : x.skillId ? { page: { kind: 'skill', skillId: x.skillId } } : { sheet: { kind: 'skill', slug: x.key } }),
          }),
      });
    }
    const fresh = got.q === q ? got : NONE;
    for (const f of fresh.files) out.push({ id: `file:${f.path}`, group: 'Files', name: f.name, note: f.line ? `${folderName(f.folder)} · ${f.line}` : `${folderName(f.folder)} · ${when(f.modifiedAt)}`, file: f, go: () => openFile({ name: f.name, path: f.path, kind: f.kind, size: f.size, modifiedAt: f.modifiedAt, hidden: false }) });
    for (const m of fresh.mail) out.push({ id: `mail:${m.id}`, group: 'Mail', name: m.subject || 'No subject', note: `${m.from.name || m.from.address} · ${when(m.at)}`, mail: m, go: () => askWindow('mail', 'open', m) });
    const near = (e: CalendarEvent): number => {
      const away = startsAt(e).getTime() - Date.now();
      return away >= -DAY / 2 ? away : DAY * 1000 - away;
    };
    const series = new Set<string>();
    for (const e of events.filter((x) => says(`${x.title} ${x.place} ${x.notes} ${x.guests.map((g) => `${g.name} ${g.address}`).join(' ')}`, q)).sort((a, b) => near(a) - near(b))) {
      /* A thing that repeats is found once, at its next time. */
      const of = e.repeats ? `${e.calendarId}:${e.title}` : e.id;
      if (series.has(of)) continue;
      series.add(of);
      out.push({ id: `event:${e.id}`, group: 'Calendar', name: e.title || 'No title', note: `${eventWhen(e)}${e.place ? ` · ${e.place}` : ''}`, event: e, go: () => calendarAt.open(e) });
      if (series.size >= 20) break;
    }
    for (const r of runs.filter((x) => says(`${x.threadTitle ?? ''} ${x.prompt} ${x.botName}`, q)).slice(0, 12)) out.push({ id: `run:${r.runId}`, group: 'Receipts', name: r.threadTitle?.trim() || r.prompt || 'A job', note: `${r.botName} · ${when(r.endedAt ?? r.startedAt)}`, run: r, go: () => actions.setView({ kind: 'run', runId: r.runId }) });
    for (const b of bots.filter((x) => !x.archived && says(`${x.name} ${x.role}`, q))) {
      out.push({
        id: `bot:${b.id}`,
        group: 'Agents',
        name: b.name,
        note: doing(state, b).words,
        botId: b.id,
        go: () => {
          command('open:lobstack');
          void actions.openBot(b.id);
        },
      });
    }
    /* What was said to them, and what they said. */
    /* Only where every word that matters was said, as everywhere else here. */
    const words = fresh.words.filter((h) => says(`${snippetParts(h.snippet).map((x) => x.text).join('')} ${h.threadTitle}`, q));
    messageEntries(state, actions, words).forEach((e, i) => {
      const botId = words[i]!.botId;
      out.push({ id: e.id, group: 'Agents', name: e.label, note: e.hint, ...(botId ? { botId } : {}), go: () => (command('open:lobstack'), e.run()) });
    });
    for (const id of (Object.keys(PAGES) as PageId[]).filter((x) => x !== 'home' && says(`${PAGES[x].name} ${PAGES[x].words ?? ''}`, q)).sort((a, b) => Number(says(PAGES[b].name, q)) - Number(says(PAGES[a].name, q)))) out.push({ id: `set:${id}`, group: 'Settings', name: PAGES[id].name, note: PAGES[id].sub ?? 'Settings', page: id, go: () => goSettings(actions, id) });
    for (const l of logins.filter((x) => says(`${x.site} ${x.username}`, q))) out.push({ id: `login:${l.id}`, group: 'Settings', name: `${l.site} login`, note: `Passwords · ${l.username}`, page: 'login', go: () => goSettings(actions, 'vault') });
    return out;
  }, [open, q, rates, got, events, runs, logins, skills, state, actions, bots]);
  return { all, busy: busy && got.q !== q };
}
