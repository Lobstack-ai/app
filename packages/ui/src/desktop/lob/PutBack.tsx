import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Approval, Id, Run, RunUndoPlan, ToolCall } from '@harness/core';
import { useActions, useAppState, type Actions } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { couldHaveChangedFiles } from '../../components/UndoChanges.js';
import { queueComposerFill } from '../../lib/composerFill.js';
import { calendarAt } from '../agenda.js';
import { G, p } from '../p.js';
import { Btn, Link, stage } from '../parts.js';
import { readAsk } from './asks.js';

/** Put It Back: everything an agent changed in a job goes back from its receipt. What can't says so, with the next best thing. */

const NO = 'M5 5l14 14M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z';
type Kind = 'added' | 'changed' | 'deleted';
const DID: Record<Kind, string> = { added: 'Made', changed: 'Changed', deleted: 'Deleted' };
const BACK: Record<Kind, string> = { added: 'Moves to Trash', changed: 'Your earlier version comes back', deleted: 'Comes back' };
const LOOKS: ReadonlySet<Approval['kind']> = new Set<Approval['kind']>(['read', 'url', 'files', 'login']);
const KINDS: readonly Kind[] = ['added', 'changed', 'deleted'];
const nameOf = (path: string): string => path.split(/[\\/]/).pop() || path;
const line = (k: Kind, n: number): string => `${DID[k]} ${n} ${n === 1 ? 'file' : 'files'}`;

/** What an agent did that can't be called back, and what a person can do instead. */
export interface Gone {
  name: string;
  why: string;
  instead: string | null;
  go: (actions: Actions) => void;
}
const say = (actions: Actions, a: Approval, words: string): void => void actions.openThread(a.threadId).then(() => queueComposerFill(words));

export function goneFrom(approvals: readonly Approval[], agent: string): Gone[] {
  return approvals.flatMap((a): Gone[] => {
    if (a.state !== 'granted') return [];
    const it = readAsk(a, agent);
    const name = a.intention;
    if (it.warn === 'Moves money') return [{ name, why: 'The money has left', instead: 'Ask for a Refund', go: (x) => say(x, a, `Ask for our money back for this payment: ${name}. Show me the message first.`) }];
    if (!it.warn) return [];
    if (/git(hub|lab)?\b|push|pull request|merge/i.test(`${a.target} ${a.intention}`)) return [{ name, why: 'Other people may already have it', instead: `Ask ${agent} to Reverse It`, go: (x) => say(x, a, `Prepare a change that reverses this: ${name}`) }];
    if (/^Calendar/.test(it.head)) return [{ name, why: 'Everyone has their invite', instead: 'Open Calendar', go: () => calendarAt.open() }];
    if (it.head.includes('sends as you')) return [{ name, why: /mail|reply/i.test(it.head) ? 'An email can’t be called back' : 'It can’t be called back', instead: 'Write a Follow-Up', go: (x) => say(x, a, `Write a follow-up to this: ${name}. Say `) }];
    return [];
  });
}

export interface Changed {
  plan: RunUndoPlan | null;
  gone: Gone[];
  /** You said yes to something that wasn't only looking, so “it only read” would not be true. */
  acted: boolean;
  /** Files that can go back now. */
  can: number;
  words: string;
  read: () => Promise<void>;
}

/** What a finished job changed on this computer, and what it did that can't go back. */
export function useChanged(run: Pick<Run, 'id' | 'status' | 'botId'> | null | undefined, calls: readonly ToolCall[] | undefined, approvals: readonly Approval[]): Changed {
  const state = useAppState();
  const actions = useActions();
  const [plan, setPlan] = useState<RunUndoPlan | null>(null);
  const could = run ? couldHaveChangedFiles(run, calls) : false;
  const id = run?.id;
  const read = useCallback(async () => {
    if (id) setPlan(await actions.undoPlan(id));
  }, [actions, id]);
  useEffect(() => {
    setPlan(null);
    if (could) void read();
  }, [could, read]);
  const agent = botById(state, run?.botId ?? null)?.name ?? 'The agent';
  const gone = useMemo(() => goneFrom(approvals, agent), [approvals, agent]);
  const files = plan?.state === 'available' ? plan.files : [];
  const words = KINDS.map((k) => files.filter((f) => f.change === k).length)
    .flatMap((n, i) => (n > 0 ? [line(KINDS[i]!, n)] : []))
    .join(', ');
  const acted = approvals.some((a) => a.state === 'granted' && !LOOKS.has(a.kind));
  return { plan, gone, acted, can: files.length, words, read };
}

/** Under a reply: "Changed 3 files · Put It Back". */
export function PutBackLine({ run, calls, approvals, title }: { run: Run; calls: readonly ToolCall[] | undefined; approvals: readonly Approval[]; title: string }): JSX.Element | null {
  const changed = useChanged(run, calls, approvals);
  const [open, setOpen] = useState(false);
  if (changed.plan?.state === 'undone')
    return (
      <div className={p('pbk-c')}>
        <span className={p('muted')}>{changed.plan.back ? `You put back ${changed.plan.back} of its changes` : 'You put its changes back'}</span>
      </div>
    );
  if (!changed.can) return null;
  return (
    <div className={p('pbk-c')}>
      <span className={p('muted')}>{changed.words}</span>
      <Link aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Put It Back
      </Link>
      {open ? <PutBack botId={run.botId} runId={run.id} title={title} at={run.endedAt ?? run.startedAt} changed={changed} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** "What It Changed", on a receipt. */
export function WhatChanged({ changed }: { changed: Changed }): JSX.Element {
  const files = changed.plan?.state === 'available' ? changed.plan.files : [];
  const none = files.length === 0 && changed.gone.length === 0 && changed.plan?.state !== 'undone';
  return (
    <div className={p('pbk-sum')}>
      <b>What It Changed</b>
      {none ? <p className={p('muted')}>{changed.acted ? 'No files on this computer' : 'Nothing. It only read things'}</p> : null}
      {KINDS.map((k) => {
        const of = files.filter((f) => f.change === k);
        return of.length > 0 ? (
          <div key={k} className={p('pbk-l')}>
            <G i="doc" s={15} />
            <span>
              {line(k, of.length)}
              {of.length === 1 ? `: ${nameOf(of[0]!.path)}` : ''}
            </span>
          </div>
        ) : null;
      })}
      {changed.gone.map((x, i) => (
        <div key={i} className={p('pbk-l no')}>
          <G d={NO} s={15} />
          <span>
            {x.name}
            <small>{x.why}</small>
          </span>
        </div>
      ))}
      {changed.plan?.state === 'undone' ? (
        <div className={p('pbk-l ok')}>
          <G i="check" s={15} />
          <span>{changed.plan.back ? `You put back ${changed.plan.back} of its changes` : 'You put its changes back'}</span>
        </div>
      ) : null}
    </div>
  );
}

export function PutBack({ runId, botId, title, at, changed, onClose }: { runId: Id; botId: Id; title: string; at: string; changed: Changed; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [asked] = useState(changed);
  const files = asked.plan?.state === 'available' ? asked.plan.files : [];
  const since = useMemo(() => new Set(asked.plan?.changedSince ?? []), [asked]);
  const [sel, setSel] = useState<ReadonlySet<string>>(() => new Set(files.filter((f) => !since.has(f.path)).map((f) => f.path)));
  const [open, setOpen] = useState<ReadonlySet<Kind>>(() => new Set(files.length < 7 ? KINDS : []));
  const [done, setDone] = useState<number | null>(null);
  const [tell, setTell] = useState('');
  const [busy, setBusy] = useState(false);
  const from = useRef(document.activeElement as HTMLElement | null);
  const box = useRef<HTMLDivElement>(null);
  const agent = botById(state, botId);
  const name = agent?.name ?? 'The agent';

  useEffect(() => {
    box.current?.querySelector<HTMLElement>('textarea, [data-first]')?.focus({ preventScroll: true });
  }, [done]);
  useEffect(() => () => from.current?.focus?.({ preventScroll: true }), []);
  const close = (): void => {
    onClose();
    void changed.read();
  };
  const toggle = (paths: readonly string[], on: boolean): void =>
    setSel((s) => {
      const next = new Set(s);
      for (const x of paths) on ? next.add(x) : next.delete(x);
      return next;
    });
  const go = async (): Promise<void> => {
    if (busy || sel.size === 0) return;
    setBusy(true);
    const got = await actions.ask('run.undo', { runId, paths: [...sel] });
    setBusy(false);
    if (!got) return;
    setDone(got.restored.length);
    void changed.read();
  };
  const undo = async (): Promise<void> => {
    const got = await actions.ask('run.redo', { runId });
    if (!got) return;
    setDone(null);
    void changed.read();
  };
  const teach = async (): Promise<void> => {
    const text = tell.trim();
    if (!text) return;
    const kept = await actions.ask('memory.create', { scope: 'bot', scopeId: botId, text, kind: 'preference' });
    if (!kept) return;
    close();
    actions.store.toast('info', `${name} will do that from now on`, { label: 'See It', run: () => actions.setView({ kind: 'agent', botId }) });
  };

  const row = (f: RunUndoPlan['files'][number]): JSX.Element => {
    const mine = since.has(f.path);
    return (
      <div key={f.path} className={p('pbk-r')}>
        <label>
          <input type="checkbox" checked={sel.has(f.path)} onChange={(e) => toggle([f.path], e.target.checked)} />
          <span className={p('two grow')}>
            <span className={p('clip')} title={f.path}>
              {nameOf(f.path)}
            </span>
            <small className={p(mine ? 'amb' : 'muted')}>{mine ? 'You changed this since. Tick it to put it back anyway' : BACK[f.change]}</small>
          </span>
        </label>
      </div>
    );
  };
  const head = (t: string, s: string): JSX.Element => (
    <div className={p('pbk-h')}>
      <BotSigil id={botId} name={name} size={36} />
      <span className={p('two grow')}>
        <b>{t}</b>
        <small className={p('muted')}>{s}</small>
      </span>
      <Btn kind="ghost icon" aria-label="Close" onClick={close}>
        <G i="x" s={16} />
      </Btn>
    </div>
  );

  return createPortal(
    <div
      id="pb-sheet"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close();
      }}
    >
      <div className={p('st-scrim')} onClick={close} />
      {done !== null ? (
        <div className={p('pbk-box')} role="dialog" aria-modal="true" aria-label="Put back" ref={box}>
          {head(done === 1 ? 'It’s back how it was' : `All ${done} are back how they were`, 'The receipt stays, and says you did this')}
          <div className={p('pbk-m')}>
            <form
              className={p('pbk-tell')}
              onSubmit={(e) => {
                e.preventDefault();
                void teach();
              }}
            >
              <label htmlFor="pb-t">
                <b>What should {name} do differently?</b>
                <small className={p('muted')}>{name} follows this from now on. You can change it on its page</small>
              </label>
              <textarea id="pb-t" rows={2} placeholder="Ask me before changing a file I made" value={tell} onChange={(e) => setTell(e.target.value)} />
            </form>
          </div>
          <div className={p('pbk-f')}>
            <Btn kind="ghost" onClick={() => void undo()}>
              Undo
            </Btn>
            <span className={p('grow')} />
            <Btn onClick={close}>Not Now</Btn>
            <Btn kind="white" disabled={!tell.trim()} onClick={() => void teach()}>
              Tell {name}
            </Btn>
          </div>
        </div>
      ) : (
        <div className={p('pbk-box')} role="dialog" aria-modal="true" aria-label="Put it back" ref={box}>
          {head(title, `${name} · ${new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`)}
          <div className={p('pbk-m')}>
            {files.length > 0 ? (
              <>
                <h4>Can Go Back</h4>
                <div className={p('pbk-g')}>
                  {KINDS.map((k) => {
                    const of = files.filter((f) => f.change === k);
                    if (of.length === 0) return null;
                    if (of.length === 1) return row(of[0]!);
                    const on = of.filter((f) => sel.has(f.path)).length;
                    return (
                      <div key={k}>
                        <div className={p('pbk-r hd')}>
                          <label>
                            <input
                              type="checkbox"
                              checked={on === of.length}
                              ref={(el) => {
                                if (el) el.indeterminate = on > 0 && on < of.length;
                              }}
                              onChange={(e) => toggle(of.map((f) => f.path), e.target.checked)}
                            />
                            <span className={p('two grow')}>
                              <span>{line(k, of.length)}</span>
                              <small className={p('muted')}>{on === of.length ? 'All go back' : `${on} of ${of.length} go back`}</small>
                            </span>
                          </label>
                          <Btn kind="ghost" aria-expanded={open.has(k)} onClick={() => setOpen((s) => new Set(s.has(k) ? [...s].filter((x) => x !== k) : [...s, k]))}>
                            {open.has(k) ? 'Hide' : 'See Each'}
                          </Btn>
                        </div>
                        {open.has(k) ? <div className={p('pbk-in')}>{of.map(row)}</div> : null}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : null}
            {asked.gone.length > 0 ? (
              <>
                <h4>Can’t Go Back</h4>
                <div className={p('pbk-g')}>
                  {asked.gone.map((x, i) => (
                    <div key={i} className={p('pbk-r no')}>
                      <G d={NO} s={16} />
                      <span className={p('two grow')}>
                        <span>{x.name}</span>
                        <small className={p('muted')}>{x.why}</small>
                      </span>
                      {x.instead ? (
                        <Btn
                          onClick={() => {
                            close();
                            x.go(actions);
                          }}
                        >
                          {x.instead}
                        </Btn>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>
          <div className={p('pbk-f')}>
            <small className={p('muted grow')}>{files.length > 0 ? `Nothing is deleted. Files it made go to Trash${asked.plan?.committed ? '. Commits it made stay' : ''}` : ''}</small>
            <Btn data-first={files.length === 0 || undefined} onClick={close}>
              {files.length > 0 ? 'Cancel' : 'Close'}
            </Btn>
            {files.length > 0 ? (
              <Btn kind="white" data-first disabled={sel.size === 0 || busy} onClick={() => void go()}>
                {sel.size > 0 ? `Put Back ${sel.size}` : 'Put Back'}
              </Btn>
            ) : null}
          </div>
        </div>
      )}
    </div>,
    stage(),
  );
}
