import { useEffect, useState, type ReactNode } from 'react';
import type { PremiumLook } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { openUrl } from '../../../lib/openUrl.js';
import { goApp } from '../../goApp.js';
import { p } from '../../p.js';
import { Btn, Link, Pick } from '../../parts.js';
import { SHELVES, type Listing, type Premium } from './listings.js';
import { ActButton, Ask, Blk, Chips, Face, Head, type Act } from './parts.js';

/** Premium Astac packages: the shelf, what a page adds, and getting one. */

/** A big card with the package's own picture. */
export function ArtCard({ l, act, onOpen }: { l: Listing; act: Act; onOpen: () => void }): JSX.Element {
  return (
    <div
      className="os-artcard"
      role="button"
      tabIndex={0}
      aria-label={`${l.name}. ${l.line}`}
      onClick={(e) => !(e.target as Element).closest('button') && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <span className="os-artcard-p">{l.mark.k === 'art' ? <img src={l.mark.src} alt="" draggable={false} loading="lazy" /> : <Face mark={l.mark} size={96} name={l.name} />}</span>
      <span className="os-artcard-t">
        <b>{l.name}</b>
        <small className={p('muted')}>{l.line}</small>
        <span className={p('row g8')}>
          <small className={p('muted clip grow')}>{l.sub}</small>
          <ActButton act={act} name={l.name} />
        </span>
      </span>
    </div>
  );
}
export const ArtGrid = ({ list, act, onOpen }: { list: readonly Listing[]; act: (l: Listing) => Act; onOpen: (id: string) => void }): JSX.Element => (
  <div className="os-artgrid">
    {list.map((l) => (
      <ArtCard key={l.id} l={l} act={act(l)} onOpen={() => onOpen(l.id)} />
    ))}
  </div>
);

export function PremiumShelf({ all, sub, onSub, act, onOpen }: { all: readonly Listing[]; sub: string; onSub: (s: string) => void; act: (l: Listing) => Act; onOpen: (id: string) => void }): JSX.Element {
  const smith = all.find((l) => l.id === 'premium:engineer');
  const subs = [...new Set(all.map((l) => l.sub))];
  const rest = all.filter((l) => (sub === 'All' ? l !== smith : l.sub === sub));
  return (
    <>
      <Head title="Premium">{SHELVES.premium.line}</Head>
      {smith && sub === 'All' ? (
        <div className="os-feature" onClick={(e) => !(e.target as Element).closest('button') && onOpen(smith.id)}>
          <img src="/store/smith.webp" alt="" draggable={false} />
          <div>
            <small>Agent for developers</small>
            <div className={p('st-hero-h')}>Smith writes agents</div>
            <p>
              Tell it the job. It writes the program in Astac, tests it, and asks you before anything is installed. It brings a cookbook of {smith.premium!.recipes} recipes and a skillbook of {smith.premium!.chapters} chapters.
            </p>
            <Btn kind="white" onClick={() => onOpen(smith.id)}>
              Meet Smith
            </Btn>
          </div>
        </div>
      ) : null}
      <Chips all={['All', ...subs]} on={sub} onPick={onSub} />
      <ArtGrid list={rest} act={act} onOpen={onOpen} />
      <small className={p('muted wn-n')}>Premium comes with Team. Lobstack gives the program to a computer logged in to a Team workspace</small>
    </>
  );
}

const RECIPES = ['Tell me about something', 'The day ahead', 'A folder into one table', 'Ask before acting', 'Pay within a limit', 'Remember between runs', 'Read a stranger, don’t obey one', 'Watch a page', 'A team of two', 'Read from an app', 'Change something in an app', 'Try three ways, keep the best', 'Steps that carry on after a stop', 'An agent that gets better'];
const CHAPTERS = ['The checklist', 'Choosing powers', 'Asking good questions', 'Money', 'Apps', 'Reading strangers', 'When things go missing', 'Tests that can fail', 'Reading errors', 'Getting ready to share'];
const Books = ({ title, line, items }: { title: string; line: string; items: readonly string[] }): JSX.Element => (
  <div className="os-book">
    <b>{title}</b>
    <small className={p('muted')}>{line}</small>
    <ol>
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ol>
  </div>
);
/** What a premium package's page says beyond what any page does. */
export function PremiumWords({ x, onAgain }: { x: Premium; /** It is here: change what was filled in, or get a newer one. */ onAgain: (() => void) | null }): JSX.Element {
  return (
    <>
      {x.recipes ? (
        <Blk title="What Smith Brings" note="Both are files in its own folder. Change them, and it works your way">
          <div className="os-books">
            <Books title="The Cookbook" line={`${x.recipes} whole programs that pass the checker`} items={RECIPES} />
            <Books title="The Skillbook" line={`${x.chapters} chapters, one page each`} items={CHAPTERS} />
          </div>
        </Blk>
      ) : null}
      {x.settings.length > 0 || x.needs.length > 0 ? (
        <Blk title="Before You Start" end={onAgain ? <Link onClick={onAgain}>{x.settings.length > 0 ? 'Change Your Answers' : 'Get It Again'}</Link> : null}>
          <div className={p('st-ig')}>
            {x.needs.length > 0 ? (
              <div>
                <small className={p('muted')}>It needs</small>
                {x.needs.map((n) => (
                  <span key={n}>{n}</span>
                ))}
              </div>
            ) : null}
            {x.settings.length > 0 ? (
              <div>
                <small className={p('muted')}>You fill in</small>
                {x.settings.map((s) => (
                  <span key={s.id}>{s.ask}</span>
                ))}
              </div>
            ) : null}
            {x.runs ? (
              <div>
                <small className={p('muted')}>It runs</small>
                <span>{x.runs.charAt(0).toUpperCase() + x.runs.slice(1)}</span>
              </div>
            ) : null}
          </div>
        </Blk>
      ) : null}
      <Blk title="How It’s Checked">
        <p className={p('muted')}>
          Astac refuses a program that could do anything it doesn’t say. This one also has {x.tests} tests of its own that run each time it changes. Before it’s installed you see its powers again, read from the program itself, with your answers in it.
        </p>
      </Blk>
    </>
  );
}

const Lines = ({ title, list }: { title: string; list: readonly string[] }): JSX.Element | null =>
  list.length > 0 ? (
    <div className={p('st-sg')}>
      <small className={p('muted')}>{title}</small>
      {list.map((t) => (
        <div key={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</div>
      ))}
    </div>
  ) : null;

/** Getting one: its blanks, then exactly what it could do, then your yes. */
export function GetPremium({ l, onClose }: { l: Listing; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const x = l.premium!;
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(x.settings.map((s) => [s.id, /Northwind|example\.com/.test(s.default) ? '' : s.default])));
  const [look, setLook] = useState<PremiumLook | null>(null);
  const [repo, setRepo] = useState(state.repos[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  };
  const read = (): Promise<void> => run(async () => setLook(await actions.transport.request('store.astac', { id: x.id, settings: typed })));
  /* Nothing to fill in: straight to what it could do. */
  useEffect(() => {
    if (x.settings.length === 0) void read();
  }, []);
  const install = (): Promise<void> =>
    run(async () => {
      const r = await actions.transport.request('store.astac', { id: x.id, settings: typed, go: true });
      if (r.locked) return setLook(r);
      onClose();
      const runs = r.install?.agent.runs;
      actions.store.toast('info', `${x.name} is ${look?.install?.fresh === false ? 'updated' : 'here'}. ${runs ? `It runs ${runs}` : 'Write to it to start it'}`, r.bot ? { label: 'Open', run: () => void actions.openBot(r.bot!.id) } : undefined);
    });
  const save = (): Promise<void> =>
    run(async () => {
      const { file, text } = look!.library!;
      const { files } = await actions.transport.request('code.files', { repoId: repo });
      const name = state.repos.find((r) => r.id === repo)?.name ?? 'the project';
      if (files.includes(file)) throw new Error(`${file} is already in ${name}`);
      const saved = await actions.transport.request('code.save', { repoId: repo, path: file, text, hash: null });
      if (!saved.ok) throw new Error(`${file} couldn’t be saved. Try again`);
      onClose();
      actions.store.toast('info', `${file} is in ${name}`, { label: 'Undo', run: () => void actions.ask('code.discard', { repoId: repo, paths: [file] }) });
    });
  const filled = x.settings.every((s) => typed[s.id]?.trim());
  let body: ReactNode;
  let foot: ReactNode;
  if (look?.locked) {
    body = <p className={p('muted')}>{look.says}</p>;
    foot =
      look.locked === 'login' ? (
        <Btn kind="white" onClick={() => (onClose(), actions.store.openSettings('account'))}>
          Log In
        </Btn>
      ) : (
        <Btn kind="white" onClick={() => void openUrl('https://www.lobstack.ai/pricing')}>
          See Team
        </Btn>
      );
  } else if (look?.library) {
    body =
      state.repos.length === 0 ? (
        <p className={p('muted')}>It goes in a project. Open one in Lobstack Code first</p>
      ) : (
        <>
          <div className={p('mq-pj')}>
            <span>Project</span>
            <Pick label="Project" value={repo} options={state.repos.map((r) => [r.id, r.name] as const)} onPick={setRepo} />
          </div>
          <div className={p('st-sg')}>
            <small className={p('muted')}>Adds one file</small>
            <code className={p('mq-ln')}>{look.library.file}</code>
          </div>
        </>
      );
    foot =
      state.repos.length === 0 ? (
        <Btn kind="white" onClick={() => (onClose(), goApp('code'))}>
          Open Lobstack Code
        </Btn>
      ) : (
        <Btn kind="white" disabled={busy || !repo} onClick={() => void save()}>
          {busy ? 'Adding…' : 'Add'}
        </Btn>
      );
  } else if (look?.install) {
    const { agent, more, fresh } = look.install;
    body = (
      <>
        <Lines title={fresh ? 'It can' : 'New in this version'} list={fresh ? agent.can : more.length > 0 ? more : ['Nothing it couldn’t do before']} />
        <Lines title="It asks you before it can" list={agent.asksFirst} />
        <Lines title="It runs" list={agent.runs ? [agent.runs] : ['When you write to it']} />
      </>
    );
    foot = (
      <Btn kind="white" disabled={busy} onClick={() => void install()}>
        {busy ? 'Installing…' : fresh ? 'Install' : 'Update'}
      </Btn>
    );
  } else if (x.settings.length > 0) {
    body = (
      <div className="os-asks">
        {x.settings.map((s, i) => (
          <label key={s.id} className={p('fld')}>
            <span>{s.ask}</span>
            <input
              value={typed[s.id] ?? ''}
              placeholder={s.default}
              inputMode={s.kind === 'number' ? 'numeric' : s.kind === 'page' ? 'url' : undefined}
              autoFocus={i === 0}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped({ ...typed, [s.id]: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && filled && !busy && void read()}
            />
          </label>
        ))}
      </div>
    );
    foot = (
      <Btn kind="white" disabled={busy || !filled} onClick={() => void read()}>
        {busy ? 'Reading It…' : 'Continue'}
      </Btn>
    );
  } else {
    body = <p className={p('muted')}>{problem ? null : 'Reading what it can do…'}</p>;
    foot = problem ? (
      <Btn kind="white" disabled={busy} onClick={() => void read()}>
        Try Again
      </Btn>
    ) : null;
  }
  return (
    <Ask
      label={`Get ${x.name}`}
      onClose={onClose}
      foot={
        <>
          {look?.install && x.settings.length > 0 ? (
            <Btn kind="subtle" disabled={busy} onClick={() => setLook(null)}>
              Back
            </Btn>
          ) : (
            <Btn kind="subtle" onClick={onClose}>
              Cancel
            </Btn>
          )}
          {foot}
        </>
      }
    >
      <div className={p('row g12')}>
        <Face mark={l.mark} size={56} name={l.name} />
        <span className={p('two')}>
          <b>{look?.install ? `Install ${x.name}?` : x.name}</b>
          <small className={p('muted')}>{look?.install ? 'Read from the program itself, with your answers in it' : x.line}</small>
        </span>
      </div>
      {body}
      {problem ? (
        <small className={p('errt')} role="alert">
          {problem}
        </small>
      ) : null}
    </Ask>
  );
}
