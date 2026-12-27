import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SHOWN_NAMES, shownNeeds, shownStepWords, shownWhenWords, type Bot, type FilePlace, type Id, type ShownAsk, type ShownName, type ShownStep, type ShownWhen } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import type { Glyph } from '../../glyphs.js';
import { goApp } from '../../goApp.js';
import { LEVEL, PLACE, accessOf, setAccess } from '../../os/agents/access.js';
import { askFolder } from '../../os/files/Pick.js';
import { G, p } from '../../p.js';
import { Btn, Pick, stage } from '../../parts.js';
import { nameOfPath } from '../../saveFile.js';
import { autoToOpen, jobOf, readShown, shownJob, showOnce, useShowOnce, watch, whensFor, type ShowNow } from '../../showOnce.js';
import { tell } from '../../tell.js';
import { useTool } from '../../tools.js';

/** Show It Once: do a job yourself, and an agent does it from then on. The bar while it watches, and the sheets before and after. */

const ICON: Record<ShownStep['k'], Glyph> = { save: 'dl', move: 'folder', archive: 'archive', trash: 'trash', flag: 'flag', reply: 'reply' };

export function ShowOnce(): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const now = useShowOnce();
  const bots = state.bots.filter((b) => !b.archived);
  useTool('showonce', (d) => {
    const had = typeof d.jobId === 'string' ? shownJob(d.jobId) : undefined;
    if (had) {
      const { botId, mail, folder, when, steps, ask, not } = had;
      return showOnce.put({ k: 'check', id: had.id, job: { botId, mail, folder, when, steps, ask, not } });
    }
    const botId = typeof d.botId === 'string' ? d.botId : bots[0]?.id;
    if (botId) showOnce.put({ k: 'start', botId });
    else tell('Add an agent first, then show it a job', { warn: true });
  });
  useEffect(() => {
    void readShown(actions);
    return actions.transport.on('shown.changed', ({ say, jobId }) => {
      void readShown(actions);
      if (!say) return;
      const name = botById(actions.store.getSnapshot(), shownJob(jobId ?? '')?.botId)?.name ?? 'It';
      actions.store.toast('info', say, {
        label: 'Keep Asking',
        run: () => void actions.ask('shown.set', { id: jobId!, ask: 99 }).then((ok) => ok && actions.store.toast('info', `${name} asks every time`)),
      });
    });
  }, [actions]);
  if (!now) return null;
  return createPortal(now.k === 'watch' ? <Bar now={now} /> : <Sheet now={now} bots={bots} />, stage());
}

function Bar({ now }: { now: Extract<ShowNow, { k: 'watch' }> }): JSX.Element {
  const state = useAppState();
  const name = botById(state, now.botId)?.name ?? 'It';
  const { did, mail, file } = now.seen;
  return (
    <div id="sw-bar" role="status">
      <div className={p('lc-h')}>
        <BotSigil id={now.botId} name={name} size={28} />
        <span className={p('two grow')}>
          <b>{now.paused ? 'Paused' : `${name} is watching`}</b>
          <small className={p('muted')}>{now.paused ? 'Nothing you do now is written down' : 'Mail and Files only. Never money or passwords'}</small>
        </span>
      </div>
      {did.length > 0 ? (
        <ol className={p('lc-l')}>
          {did.map((x, i) => (
            <li key={i}>
              <G i={ICON[x.step.k]} s={15} />
              <span>{shownStepWords(x.step, true)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className={p('lc-e')}>{mail || file ? '' : 'Do the job the way you always do. Try an email with a bill: open it, save its PDF, then archive it'}</p>
      )}
      <div className={p('lc-f')}>
        <Btn
          kind="ghost"
          onClick={() => {
            showOnce.put(null);
            tell('Stopped. Nothing was learned, and what you did stays done');
          }}
        >
          Cancel
        </Btn>
        <Btn kind="ghost" onClick={() => showOnce.put({ ...now, paused: !now.paused })}>
          {now.paused ? 'Go On' : 'Pause'}
        </Btn>
        <span className={p('grow')} />
        <Btn kind="white" disabled={did.length === 0} onClick={() => showOnce.put({ k: 'check', job: jobOf(now.seen, now.botId) })}>
          That’s the Job
        </Btn>
      </div>
    </div>
  );
}

const PLACES: ReadonlyArray<FilePlace['id']> = ['documents', 'downloads', 'pictures', 'desktop'];
/** Where a step can put a file: the person's own folders, and those inside Documents. */
function useFolders(): ReadonlyArray<readonly [path: string, name: string]> {
  const actions = useActions();
  const [list, setList] = useState<ReadonlyArray<readonly [string, string]>>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { places } = await actions.transport.request('files.places', {});
      const own = places.filter((x) => PLACES.includes(x.id)).map((x) => [x.path, x.name] as const);
      const docs = places.find((x) => x.id === 'documents');
      const inside = docs ? (await actions.transport.request('files.list', { path: docs.path })).entries.filter((e) => e.kind === 'folder' && !e.name.startsWith('.')).slice(0, 40).map((e) => [e.path, e.name] as const) : [];
      if (live) setList([...own, ...inside]);
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [actions]);
  return list;
}

function Sheet({ now, bots }: { now: Exclude<ShowNow, { k: 'watch' }>; bots: readonly Bot[] }): JSX.Element {
  const actions = useActions();
  const box = useRef<HTMLDivElement>(null);
  const close = (): void => showOnce.put(null);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu') || document.getElementById('fp')) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => globalThis.removeEventListener('keydown', esc, true);
  }, []);
  const botId = now.k === 'start' ? now.botId : now.job.botId;
  const bot = bots.find((b) => b.id === botId);
  const head = (title: string, words: string): JSX.Element => (
    <div className={p('pbk-h')}>
      <BotSigil id={botId} name={bot?.name} size={36} />
      <span className={p('two grow')}>
        <b>{title}</b>
        <small className={p('muted')}>{words}</small>
      </span>
      <Btn kind="ghost icon" aria-label="Close" onClick={close}>
        <G i="x" s={16} />
      </Btn>
    </div>
  );
  return (
    <div id="sw-sheet">
      <div className={p('st-scrim')} onClick={close} />
      <div ref={box} className={p('pbk-box sw-box')} role="dialog" aria-modal="true" aria-label="Show it once">
        {now.k === 'start' ? (
          <>
            {head('Show It Once', 'Do the job yourself. An agent learns it, and does it from then on')}
            <div className={p('pbk-m sw-in')}>
              <div className={p('sho-row')}>
                <span className={p('grow')}>Who should learn it</span>
                <Pick label="Agent" value={now.botId} options={bots.map((b) => [b.id, b.name] as const)} onPick={(id) => showOnce.put({ k: 'start', botId: id })} />
              </div>
              <div className={p('sho-row')}>
                <span className={p('two grow')}>
                  <span>What it sees</span>
                  <small className={p('muted')}>Files you save, move or rename, and emails you answer, flag or put away</small>
                </span>
              </div>
              <div className={p('sho-row')}>
                <span className={p('two grow')}>
                  <span>What it never sees</span>
                  <small className={p('muted')}>Your Wallet, passwords, PINs, or anything while it’s paused</small>
                </span>
              </div>
            </div>
            <div className={p('pbk-f')}>
              <span className={p('grow')} />
              <Btn onClick={close}>Cancel</Btn>
              <Btn
                kind="white"
                autoFocus
                onClick={() => {
                  watch(actions, now.botId);
                  goApp('mail');
                }}
              >
                Start
              </Btn>
            </div>
          </>
        ) : now.k === 'check' ? (
          <Check now={now} bot={bot} head={head} />
        ) : (
          <Try now={now} bot={bot} head={head} />
        )}
      </div>
    </div>
  );
}

type Head = (title: string, words: string) => ReactNode;
const NAMES: readonly ShownName[] = ['own', 'sm', 's', 'sn'];

function Check({ now, bot, head }: { now: Extract<ShowNow, { k: 'check' }>; bot: Bot | undefined; head: Head }): JSX.Element {
  const actions = useActions();
  const folders = useFolders();
  const [counts, setCounts] = useState<Partial<Record<ShownWhen, number>>>({});
  const [busy, setBusy] = useState(false);
  const { job } = now;
  const name = bot?.name ?? 'It';
  const put = (change: Partial<ShownAsk>): void => showOnce.put({ ...now, job: { ...job, ...change } });
  const step = (i: number, change: object): void => put({ steps: job.steps.map((s, j) => (j === i ? ({ ...s, ...change } as ShownStep) : s)) });
  const about = `${job.mail?.accountId} ${job.mail?.at} ${job.folder}`;
  useEffect(() => {
    let live = true;
    void actions.transport.request('shown.counts', { job }).then((r) => live && setCounts(r.counts), () => undefined);
    return () => {
      live = false;
    };
  }, [actions, about]);
  const answers = job.steps.some((s) => s.k === 'reply');
  const needs = bot ? shownNeeds(job, bot.access) : [];
  const folder = (i: number, dir: string): JSX.Element => (
    <Pick
      label="Folder"
      value={dir}
      options={[...(folders.some(([x]) => x === dir) ? [] : [[dir, nameOfPath(dir)] as const]), ...folders, ['…', 'Another Folder…'] as const]}
      onPick={(to) => (to === '…' ? void askFolder({ title: 'Where it goes', ok: 'Pick', from: dir }).then((x) => x && step(i, { dir: x })) : step(i, { dir: to }))}
    />
  );
  const go = async (): Promise<void> => {
    setBusy(true);
    const got = await actions.ask('shown.try', { job });
    setBusy(false);
    if (got) showOnce.put({ ...now, k: 'try', lines: got.lines, off: [] });
  };
  return (
    <>
      {head('Is This the Job?', `${name} wrote down what you did. Change anything that isn’t right`)}
      <div className={p('pbk-m')}>
        <h4>When</h4>
        <div className={p('pbk-g')} role="radiogroup" aria-label="When">
          {whensFor(job).map((k) => (
            <button key={k} type="button" className={p('pbk-r sw-t')} role="radio" aria-checked={job.when === k} onClick={() => put({ when: k, not: [] })}>
              <i className={p('tl-ra', job.when === k && 'on')} />
              <span className={p('grow')}>{shownWhenWords(k, job)}</span>
              <small className={p('muted')}>{counts[k] === undefined ? '' : `${counts[k]} ${job.mail ? 'last week' : 'there now'}`}</small>
            </button>
          ))}
        </div>
        <h4>Then</h4>
        <div className={p('pbk-g')}>
          {job.steps.length === 0 ? <div className={p('pbk-r muted')}>Every step was left out</div> : null}
          {job.steps.map((s, i) => (
            <div key={i} className={p('pbk-r sw-s')}>
              <span className={p('sw-n num')}>{i + 1}</span>
              <span className={p('grow sw-se')}>
                {s.k === 'save' ? (
                  <>
                    Save the {/\.pdf$/i.test(s.file) ? 'PDF' : 'attachment'} in {folder(i, s.dir)} named{' '}
                    <Pick label="Name" value={s.nm} options={[...NAMES.map((k) => [k, SHOWN_NAMES[k]] as const), ...(s.lit ? [['lit', `“${s.lit}”`] as const] : [])]} onPick={(nm) => step(i, { nm })} />
                  </>
                ) : s.k === 'move' ? (
                  <>Move it to {folder(i, s.dir)}</>
                ) : (
                  shownStepWords(s)
                )}
              </span>
              <Btn kind="ghost icon" aria-label="Leave this step out" title="Leave This Out" onClick={() => put({ steps: job.steps.filter((_, j) => j !== i) })}>
                <G i="x" s={14} />
              </Btn>
            </div>
          ))}
        </div>
        <h4>Before It Does It</h4>
        <div className={p('pbk-g')}>
          <div className={p('pbk-r')}>
            <span className={p('two grow')}>
              <span>Ask me</span>
              <small className={p('muted')}>{answers ? 'Answers always ask, because they go out in your name' : 'Everything here can be put back'}</small>
            </span>
            {answers ? (
              <small className={p('muted')}>Every time</small>
            ) : (
              <Pick label="Ask me" value={job.ask > 9 ? '99' : job.ask > 0 ? '3' : '0'} options={[['3', 'The First 3 Times'], ['99', 'Every Time'], ['0', 'Not at All']]} onPick={(ask) => put({ ask: Number(ask) })} />
            )}
          </div>
          {needs.map((n) => (
            <div key={n.place} className={p('pbk-r')}>
              <G i="warn" s={18} c="var(--amber)" />
              <span className={p('two grow')}>
                <span>
                  {name} can’t {n.words} yet
                </span>
                <small className={p('muted')}>
                  It has “{LEVEL[accessOf(bot!)[n.place]]}” for {n.place === 'send' ? 'sending as you' : PLACE[n.place].name}. This job needs “{LEVEL[n.level]}”
                </small>
              </span>
              <Btn onClick={() => void setAccess(actions, bot!, n.place, n.level)}>Allow</Btn>
            </div>
          ))}
        </div>
      </div>
      <div className={p('pbk-f')}>
        <Btn
          kind="ghost"
          onClick={() => {
            watch(actions, job.botId);
            goApp(job.mail ? 'mail' : 'files');
          }}
        >
          Show It Again
        </Btn>
        <span className={p('grow')} />
        <Btn kind="white" disabled={job.steps.length === 0 || busy} onClick={() => void go()}>
          {job.mail ? 'Try It on Last Week' : 'Try It'}
        </Btn>
      </div>
    </>
  );
}

function Try({ now, bot, head }: { now: Extract<ShowNow, { k: 'try' }>; bot: Bot | undefined; head: Head }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const { job, lines, off } = now;
  const name = bot?.name ?? 'It';
  const over = (l: (typeof lines)[number]): boolean => l.bad !== null || l.out.every((o) => o.idle);
  const on = lines.filter((l) => !over(l) && !off.includes(l.ref));
  const needs = bot ? shownNeeds(job, bot.access) : [];
  const doThem = async (): Promise<void> => {
    setBusy(true);
    const got = await actions.ask('shown.now', { job, refs: on.map((l) => l.ref) });
    setBusy(false);
    if (!got) return;
    showOnce.put({ ...now, lines: got.lines });
    if (got.done.state === 'failed') return tell(got.done.words, { warn: true });
    actions.store.toast('info', `${name} did ${on.length === 1 ? 'it' : `all ${on.length}`}`, got.back ? { label: 'Put It Back', run: () => void putBack(got.back!) } : { label: 'See Receipt', run: () => actions.setView({ kind: 'receipts' }) });
  };
  const putBack = async (doneId: Id): Promise<void> => {
    const r = await actions.ask('shown.back', { doneId });
    if (!r) return;
    tell(r.failed ?? 'Everything is back where it was', { warn: r.failed !== null });
    const again = await actions.ask('shown.try', { job });
    const at = showOnce.now();
    if (again && at?.k === 'try') showOnce.put({ ...at, lines: again.lines });
  };
  const turnOn = async (): Promise<void> => {
    setBusy(true);
    const not = [...new Set([...job.not, ...lines.filter((l) => off.includes(l.ref)).flatMap((l) => (l.address ? [l.address] : []))])];
    const made = await actions.ask('shown.save', { job: { ...job, not }, ...(now.id ? { id: now.id } : {}) });
    setBusy(false);
    if (!made) return;
    showOnce.put(null);
    await readShown(actions);
    autoToOpen.set(made.id);
    actions.setView({ kind: 'routines' });
    tell(`${name} does this from now on${made.ask ? (made.ask > 9 ? ', and asks each time' : '. It asks the first 3 times') : ''}`);
  };
  return (
    <>
      {head(job.mail ? 'If It Had Run Last Week' : 'If It Ran Now', lines.length > 0 && lines.every(over) ? 'All done. It’s ready for the next one' : 'Nothing has changed yet. Untick anything it got wrong')}
      <div className={p('pbk-m')}>
        <div className={p('pbk-g sw-tr')}>
          {lines.length === 0 ? <div className={p('pbk-r muted')}>Nothing matched last week. It will wait for the next one</div> : null}
          {lines.map((l) => {
            const ticked = !off.includes(l.ref);
            return (
              <div key={l.ref} className={p('pbk-r', over(l) && 'off')}>
                <label>
                  <input type="checkbox" checked={ticked && !l.bad} disabled={over(l)} onChange={() => showOnce.put({ ...now, off: ticked ? [...off, l.ref] : off.filter((x) => x !== l.ref) })} />
                  <span className={p('two grow')}>
                    <span className={p('clip')}>{l.from ? `${l.from}: ${l.name}` : l.name}</span>
                    {l.bad ? <small className={p('amb')}>Skipped. {l.bad}</small> : <small className={p('muted')}>{ticked ? l.out.map((o) => o.words).join(' · ') : l.from ? `Not this one. It will leave ${l.from} alone` : 'Not this one'}</small>}
                  </span>
                </label>
              </div>
            );
          })}
        </div>
      </div>
      {needs.length > 0 ? (
        <div className={p('sw-need')}>
          <G i="warn" s={16} c="var(--amber)" />
          <span className={p('grow')}>
            {name} needs to {needs.map((n) => n.words).join(' and ')}
          </span>
          <Btn onClick={() => void setAccess(actions, bot!, needs[0]!.place, needs[0]!.level)}>Allow</Btn>
        </div>
      ) : null}
      <div className={p('pbk-f')}>
        <Btn kind="ghost" onClick={() => showOnce.put({ k: 'check', job, ...(now.id ? { id: now.id } : {}) })}>
          Back
        </Btn>
        <span className={p('grow')} />
        {on.length > 0 ? (
          <Btn disabled={needs.length > 0 || busy} onClick={() => void doThem()}>
            Do {on.length === 1 ? 'This One' : `These ${on.length}`} Now
          </Btn>
        ) : null}
        <Btn kind="white" disabled={needs.length > 0 || busy} onClick={() => void turnOn()}>
          {now.id ? 'Save' : 'Turn It On'}
        </Btn>
      </div>
    </>
  );
}
