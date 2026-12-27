import { guessName, shownStem, type MailAddress, type MailThread, type MethodName, type MethodParams, type MethodResults, type ShownAsk, type ShownJob, type ShownLine, type ShownStep, type ShownWhen, BILL_WORDS } from '@harness/core';
import { useSyncExternalStore } from 'react';
import { listen } from '../client/heard.js';
import type { Actions } from '../state/app.js';

/**
 * Show It Once: what the person does in Mail and Files, written down as steps
 * while they do it. It is read off what these windows really asked the
 * service to do, so a step is something that happened. Undone is unlearned.
 */
export interface MailSeen {
  accountId: string;
  from: MailAddress;
  subject: string;
  at: string;
  files: number;
}
export type Deed =
  | { do: 'saved'; path: string; name: string; mail: MailSeen }
  | { do: 'moved'; path: string; to: string }
  | { do: 'trashed'; path: string }
  | { do: 'filed'; to: 'archive' | 'trash' | 'inbox'; mail: MailSeen }
  | { do: 'flagged'; on: boolean; mail: MailSeen }
  | { do: 'answered'; text: string; mail: MailSeen };
interface Did {
  step: ShownStep;
  /** The file it was done to, where it is now. */
  path?: string;
}
export interface Seen {
  mail: MailSeen | null;
  /** The folder the first file was moved out of, and its name. */
  file: { dir: string; name: string } | null;
  did: Did[];
}
export const NOTHING: Seen = { mail: null, file: null, did: [] };
export const dirOf = (path: string): string => path.replace(/[\\/][^\\/]*$/, '') || path;
const baseOf = (path: string): string => path.split(/[\\/]/).pop() ?? path;
const same = (a: MailSeen | null, b: MailSeen): boolean => a !== null && a.accountId === b.accountId && a.at === b.at && a.from.address === b.from.address && a.subject === b.subject;

/** One more thing they did. Only the first email's own steps count: the job is what is done to one. */
export function note(w: Seen, d: Deed): Seen {
  const without = (k: ShownStep['k']): Did[] => w.did.filter((x) => x.step.k !== k);
  if ('mail' in d) {
    if (w.file) return w;
    const mail = w.mail ?? d.mail;
    if (!same(mail, d.mail)) return w;
    switch (d.do) {
      case 'saved':
        return { ...w, mail, did: [...w.did, { path: d.path, step: { k: 'save', file: d.name, dir: dirOf(d.path), nm: 'own' } }] };
      case 'filed': {
        const did = w.did.filter((x) => x.step.k !== 'archive' && x.step.k !== 'trash');
        return d.to === 'inbox' ? { ...w, did } : { ...w, mail, did: [...did, { step: { k: d.to } }] };
      }
      case 'flagged':
        return d.on ? { ...w, mail, did: [...without('flag'), { step: { k: 'flag' } }] } : { ...w, did: without('flag') };
      case 'answered':
        return { ...w, mail, did: [...without('reply'), { step: { k: 'reply', text: d.text } }] };
    }
  }
  const at = w.did.find((x) => x.path === d.path);
  if (d.do === 'trashed') return at ? { ...w, did: w.did.filter((x) => x !== at) } : w;
  const dir = dirOf(d.to);
  const name = baseOf(d.to);
  if (at?.step.k === 'save') {
    const typed = shownStem(name);
    const { lit: _lit, ...bare } = at.step;
    const step: ShownStep = name === at.step.file || !w.mail ? { ...bare, dir, nm: 'own' } : { ...bare, dir, nm: guessName(typed, w.mail), lit: typed };
    return { ...w, did: w.did.map((x) => (x === at ? { path: d.to, step } : x)) };
  }
  if (at) return dir === w.file?.dir ? { ...w, file: null, did: w.did.filter((x) => x !== at) } : { ...w, did: w.did.map((x) => (x === at ? { path: d.to, step: { k: 'move', dir } } : x)) };
  /* A new name alone is not a job, and a second file is the same job again. */
  if (w.mail || w.did.length > 0 || dir === dirOf(d.path)) return w;
  return { mail: null, file: { dir: dirOf(d.path), name: baseOf(d.path) }, did: [{ path: d.to, step: { k: 'move', dir } }] };
}

/** What it was shown on, as a job to look over. */
export function jobOf(w: Seen, botId: string): ShownAsk {
  const steps = w.did.map((x) => x.step);
  const { mail } = w;
  const when: ShownWhen = mail ? (BILL_WORDS.test(mail.subject) && !/^Re:/i.test(mail.subject) ? 'word' : mail.files > 0 ? 'att' : 'from') : /\.pdf$/i.test(w.file?.name ?? '') ? 'pdf' : 'any';
  return { botId, mail: mail ? { accountId: mail.accountId, from: mail.from, subject: mail.subject, at: mail.at } : null, folder: mail ? null : (w.file?.dir ?? null), when, steps, ask: steps.some((s) => s.k === 'reply') ? 99 : 3, not: [] };
}
export const whensFor = (j: ShownAsk): ShownWhen[] =>
  j.mail ? (['word', 'att', 'from', 'one'] as const).filter((k) => k === j.when || k === 'from' || k === 'one' || (k === 'word' ? BILL_WORDS.test(j.mail!.subject) : j.steps.some((s) => s.k === 'save'))) : ['pdf', 'any'];

/* ---------------- on the screen ---------------- */

export type ShowNow =
  | { k: 'start'; botId: string }
  | { k: 'watch'; botId: string; seen: Seen; paused: boolean }
  | { k: 'check'; job: ShownAsk; id?: string }
  | { k: 'try'; job: ShownAsk; id?: string; lines: ShownLine[]; off: string[] };
let now: ShowNow | null = null;
const ears = new Set<() => void>();
const hear = (h: () => void): (() => void) => {
  ears.add(h);
  return () => ears.delete(h);
};
export const showOnce = {
  now: (): ShowNow | null => now,
  put: (next: ShowNow | null): void => {
    if (next?.k !== 'watch') listen(null);
    now = next;
    ears.forEach((h) => h());
  },
};
export const useShowOnce = (): ShowNow | null => useSyncExternalStore(hear, showOnce.now, showOnce.now);

const CALLS = new Set<MethodName>(['mail.thread', 'mail.saveAttachment', 'mail.move', 'mail.flag', 'mail.send', 'files.rename', 'files.move', 'files.trash']);

/** Start looking. The emails opened meanwhile are kept by their number, which changes when one is moved. */
export function watch(actions: Actions, botId: string): void {
  const known = new Map<string, MailSeen>();
  const learn = (accountId: string, t: MailThread): void => {
    const theirs = t.messages.filter((m) => !m.mine && !m.draft).at(-1);
    if (!theirs) return;
    const seen: MailSeen = { accountId, from: theirs.from, subject: theirs.subject, at: theirs.at, files: theirs.attachments.length };
    for (const m of t.messages) known.set(m.id, seen);
  };
  const mailOf = async (accountId: string, ids: readonly string[]): Promise<MailSeen | null> => {
    const had = ids.map((id) => known.get(id)).find(Boolean);
    if (had) return had;
    for (const id of ids) {
      const t = await actions.transport.request('mail.thread', { accountId, id }).catch(() => null);
      if (t) learn(accountId, t);
      if (known.get(id)) return known.get(id)!;
    }
    return null;
  };
  const add = (d: Deed): void => {
    if (now?.k === 'watch' && !now.paused) showOnce.put({ ...now, seen: note(now.seen, d) });
  };
  const heard = async (method: MethodName, params: unknown, result: unknown): Promise<void> => {
    /* The call's name says what was asked and answered: the window's own types for it. */
    const of = <M extends MethodName>(_m: M): [p: MethodParams[M], r: MethodResults[M]] => [params as MethodParams[M], result as MethodResults[M]];
    switch (method) {
      case 'mail.thread': {
        const [p, r] = of('mail.thread');
        return learn(p.accountId, r);
      }
      case 'mail.saveAttachment': {
        const [p, r] = of('mail.saveAttachment');
        const mail = p.open ? null : await mailOf(p.accountId, [p.id]);
        return mail ? add({ do: 'saved', path: r.path, name: r.name, mail }) : undefined;
      }
      case 'mail.move': {
        const [p, r] = of('mail.move');
        /* Moved, an email has a new number. The old one answers only if it was opened before. */
        const mail = await mailOf(p.accountId, [...p.ids.filter((id) => known.has(id)), ...r.ids]);
        if (!mail) return;
        for (const id of r.ids) known.set(id, mail);
        return add({ do: 'filed', to: p.to, mail });
      }
      case 'mail.flag': {
        const [p] = of('mail.flag');
        const mail = await mailOf(p.accountId, p.ids);
        return mail ? add({ do: 'flagged', on: p.flagged, mail }) : undefined;
      }
      case 'mail.send': {
        const [{ accountId, message }] = of('mail.send');
        const mail = message.answers ? await mailOf(accountId, [message.answers]) : null;
        return mail ? add({ do: 'answered', text: message.text, mail }) : undefined;
      }
      case 'files.rename': {
        const [p, r] = of('files.rename');
        return add({ do: 'moved', path: p.path, to: r.path });
      }
      case 'files.move': {
        const [p, r] = of('files.move');
        return add({ do: 'moved', path: p.path, to: r.path });
      }
      case 'files.trash':
        return add({ do: 'trashed', path: of('files.trash')[0].path });
    }
  };
  showOnce.put({ k: 'watch', botId, seen: NOTHING, paused: false });
  listen({ calls: CALLS, heard: (m, p, r) => void heard(m, p, r) });
}

/* ---------------- the jobs ---------------- */

let jobs: ShownJob[] = [];
export async function readShown(actions: Actions): Promise<void> {
  const got = await actions.transport.request('shown.list', {}).catch(() => null);
  if (!got) return;
  jobs = got.jobs;
  ears.forEach((h) => h());
}
export const shownJob = (id: string): ShownJob | undefined => jobs.find((j) => j.id === id);
export const useShownJobs = (): ShownJob[] => useSyncExternalStore(hear, () => jobs, () => jobs);

/** The automation to show open when that page comes up. */
let toOpen: string | null = null;
export const autoToOpen = {
  set: (id: string): void => {
    toOpen = id;
    ears.forEach((h) => h());
  },
  use: (): string | null => useSyncExternalStore(hear, () => toOpen, () => toOpen),
  done: (): void => void (toOpen = null),
};
