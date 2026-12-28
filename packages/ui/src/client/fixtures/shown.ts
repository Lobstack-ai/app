import { shownFits, shownName, shownWords, type Approval, type MailPage, type MailRow, type MailThread, type ShownAsk, type ShownDone, type ShownJob, type ShownLine, type ShownWhen } from '@harness/core';
import { demoFiles } from './computerFiles.js';
import { demoArrives, demoMail } from './ownMail.js';

/** Show It Once in sample mode: the service's own rules (server shown.ts), over the sample mail and files. */

interface World {
  name: (botId: string) => string;
  ask: (a: Approval) => void;
  tell: (event: { say?: string; jobId?: string }) => void;
  mail: (accountId: string) => void;
}
let jobs: ShownJob[] = [];
let seq = 0;
let shownBill = false;
const undo = new Map<string, Array<() => void>>();
const waiting = new Map<string, { job: ShownJob; line: ShownLine; world: World }>();
const base = (path: string): string => path.split('\\').pop() ?? path;
const there = (dir: string, name: string): boolean => (demoFiles('files.stat', { paths: [`${dir}\\${name}`] as unknown as string }) as { entries: unknown[] }).entries[0] !== null;

const ofMail = (accountId: string): Array<MailRow & { box: string; files: string[] }> =>
  ['inbox', 'archive'].flatMap((box) => (demoMail('mail.list', { accountId, box }, () => undefined) as MailPage).rows.map((r) => ({ ...r, box, files: (demoMail('mail.thread', { accountId, id: r.id }, () => undefined) as MailThread).messages.at(-1)?.attachments.map((f) => f.name) ?? [] })));

function lines(j: ShownAsk): ShownLine[] {
  if (!j.mail) {
    const { entries } = demoFiles('files.list', { path: j.folder! }) as { entries: Array<{ name: string; path: string; kind: string }> };
    return entries.filter((e) => e.kind === 'file' && (j.when === 'any' || /\.pdf$/i.test(e.name))).map((e) => ({ ref: e.path, from: null, address: null, name: e.name, bad: null, out: j.steps.flatMap((s) => (s.k === 'move' ? [{ k: s.k, words: `Goes to ${base(s.dir)}`, idle: false }] : [])) }));
  }
  const all = ofMail(j.mail.accountId)
    .filter((m) => shownFits(j, { from: m.from, subject: m.subject, files: m.files, mine: false }))
    .map((m): ShownLine => ({
      ref: m.id,
      from: m.from.name || m.from.address,
      address: m.from.address.toLowerCase(),
      name: m.subject,
      bad: j.steps.some((s) => s.k === 'save') && m.files.length === 0 ? 'No file attached' : null,
      out: j.steps.flatMap((s): ShownLine['out'] => {
        if (s.k === 'save')
          return m.files.map((f) => {
            const n = shownName(s, f, m);
            const has = there(s.dir, n);
            return { k: s.k, words: has ? `${n} is already in ${base(s.dir)}` : `${n} goes in ${base(s.dir)}`, idle: has };
          });
        if (s.k === 'archive') return [{ k: s.k, words: m.box === 'archive' ? 'Already in Archive' : 'Goes to Archive', idle: m.box === 'archive' }];
        if (s.k === 'trash') return [{ k: s.k, words: 'Goes to Trash', idle: false }];
        if (s.k === 'flag') return [{ k: s.k, words: m.flagged ? 'Already flagged' : 'Gets a flag', idle: m.flagged }];
        return [{ k: 'reply', words: 'An answer is written, and waits for you', idle: false }];
      }),
    }));
  const off = (l: ShownLine): number => (l.bad || l.out.every((o) => o.idle) ? 1 : 0);
  return all.sort((a, b) => off(a) - off(b));
}
function carryOut(j: ShownAsk, refs: readonly string[], w: World): { done: ShownDone; back: string } {
  const id = `sd${(seq += 1)}`;
  const back: Array<() => void> = [];
  let words = '';
  let files = 0;
  const rows = j.mail ? ofMail(j.mail.accountId).filter((m) => refs.includes(m.id)) : [];
  for (const m of rows) {
    const { accountId } = j.mail!;
    for (const s of j.steps) {
      if (s.k === 'save')
        for (const f of m.files) {
          const n = shownName(s, f, m);
          if (there(s.dir, n)) continue;
          const got = demoMail('mail.saveAttachment', { accountId, id: m.id, part: '2', dir: s.dir }, () => undefined) as { path: string };
          const at = base(got.path) === n ? got.path : (demoFiles('files.rename', { path: got.path, name: n }) as { path: string }).path;
          files += 1;
          back.unshift(() => void demoFiles('files.trash', { path: at }));
        }
      if ((s.k === 'archive' || s.k === 'trash') && m.box !== s.k) {
        demoMail('mail.move', { accountId, ids: m.ids, to: s.k }, w.mail);
        back.unshift(() => void demoMail('mail.move', { accountId, ids: m.ids, to: m.box }, w.mail));
      }
      if (s.k === 'flag') {
        demoMail('mail.flag', { accountId, ids: [m.id], flagged: true }, w.mail);
        back.unshift(() => void demoMail('mail.flag', { accountId, ids: [m.id], flagged: false }, w.mail));
      }
    }
    words = `Filed ${rows.length === 1 ? `the email from ${m.from.name}` : `${rows.length} emails`}${files ? ` and saved ${files === 1 ? 'its file' : `${files} files`}` : ''}`;
  }
  if (!j.mail) {
    for (const path of refs) {
      const to = j.steps.find((s) => s.k === 'move');
      if (to?.k !== 'move') continue;
      const now = (demoFiles('files.move', { path, to: to.dir }) as { path: string }).path;
      back.unshift(() => void demoFiles('files.move', { path: now, to: path.slice(0, path.lastIndexOf('\\')) }));
    }
    words = `Moved ${refs.length === 1 ? base(refs[0]!) : `${refs.length} files`}`;
  }
  undo.set(id, back);
  return { done: { id, at: new Date().toISOString(), state: 'done', words, threadId: null, back: back.length > 0 }, back: id };
}

/** A bill comes a little later, so the job can be seen at work. */
function billComes(j: ShownJob, w: World): void {
  if (shownBill || j.when !== 'word' || !j.mail) return;
  shownBill = true;
  setTimeout(() => {
    const ref = demoArrives({ name: 'Figma', address: 'billing@figma.example' }, 'Your January receipt', 'Thanks for your payment of $45.00. Your receipt is attached.', 'receipt-55018.pdf');
    w.mail(j.mail!.accountId);
    const line = lines(j).find((l) => l.ref === ref);
    if (!line || !j.on) return;
    if (j.ask === 0) j.log.unshift(carryOut(j, [ref], w).done);
    else {
      const id = `apr_shown_${(seq += 1)}`;
      waiting.set(id, { job: j, line, world: w });
      j.log.unshift({ id, at: new Date().toISOString(), state: 'waiting', words: shownWords(j).replace(/^./, (c) => c.toUpperCase()), threadId: null, back: false });
      w.ask({
        id, runId: 'run_triage', threadId: 'th_triage_morning', botId: j.botId, requestId: `rq_${id}`, kind: 'custom_tool', intention: `${line.from}: ${line.name}`, target: 'shown_job',
        detail: `${line.out.map((o) => o.words).join('. ')}. You can put it back afterwards`, detailJson: JSON.stringify({ kind: 'custom_tool', server: null, target: 'shown_job', readOnly: false, canRememberForSession: false, args: { mail: true }, edit: null }),
        state: 'pending', initiator: 'event', irreversible: false, decidedBy: null, rememberRule: null, decidedAt: null, createdAt: new Date().toISOString(),
      } as Approval);
    }
    w.tell({});
  }, 14_000);
}
export function demoShownDecided(id: string, yes: boolean): void {
  const at = waiting.get(id);
  if (!at) return;
  waiting.delete(id);
  const { job, line, world } = at;
  job.log = job.log.filter((l) => l.id !== id);
  if (yes) {
    job.log.unshift(carryOut(job, [line.ref], world).done);
    if (job.ask > 0 && job.ask < 9) job.ask -= 1;
  } else job.log.unshift({ id, at: new Date().toISOString(), state: 'no', words: line.name, threadId: null, back: false });
  world.tell(yes && job.ask === 0 ? { say: `${world.name(job.botId)} has done this right 3 times. It won’t ask any more`, jobId: job.id } : {});
}

export function demoShown(method: string, p: Record<string, unknown>, w: World): unknown {
  const job = p['job'] as ShownAsk;
  const mine = jobs.find((j) => j.id === p['id']);
  switch (method) {
    case 'shown.list':
      return { jobs: structuredClone(jobs) };
    case 'shown.counts':
      return { counts: Object.fromEntries((job.mail ? ['word', 'att', 'from', 'one'] : ['pdf', 'any']).map((when) => [when, lines({ ...job, when: when as ShownWhen, not: [] }).length])) };
    case 'shown.try':
      return { lines: lines(job) };
    case 'shown.now': {
      const got = carryOut(job, p['refs'] as string[], w);
      return { ...got, lines: lines(job) };
    }
    case 'shown.save': {
      if (mine) Object.assign(mine, structuredClone(job));
      else jobs = [{ ...structuredClone(job), id: `sj${(seq += 1)}`, on: true, createdAt: new Date().toISOString(), log: [] }, ...jobs];
      const made = mine ?? jobs[0]!;
      billComes(made, w);
      return structuredClone(made);
    }
    case 'shown.set':
      if (mine) Object.assign(mine, { ...(p['on'] !== undefined ? { on: p['on'] } : {}), ...(p['ask'] !== undefined ? { ask: p['ask'] } : {}) });
      return structuredClone(mine);
    case 'shown.remove':
      jobs = jobs.filter((j) => j !== mine);
      return { ok: true };
    default: {
      const id = String(p['doneId']);
      for (const back of undo.get(id) ?? []) back();
      undo.delete(id);
      for (const j of jobs) for (const d of j.log) if (d.id === id) Object.assign(d, { state: 'back', back: false });
      return { failed: null };
    }
  }
}
