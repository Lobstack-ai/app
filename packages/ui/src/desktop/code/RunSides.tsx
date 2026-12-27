import { useEffect, useState } from 'react';
import type { CodeLang, CodePackage } from '@harness/core';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { AstacMark, FileMark, None } from './parts.js';
import { hasPackage, MANIFEST, withPackage } from './packages.js';
import { baseName, isAstac, type CodeSession } from './session.js';

/** Run and Debug, Testing, and Packages. */

const PLAY = 'M7 5v14l11-7z';
const OK = 'M5 12l5 5L20 7';

export function RunSide({ session: s, path, onRun, onDebug }: { session: CodeSession; path: string | null; onRun: () => void; onDebug: () => void }): JSX.Element {
  const b = s.bench;
  const file = path && isAstac(path) ? path : null;
  const { run, paused } = b;
  const done = run?.debug && run.result && !run.result.ask;
  return (
    <>
      <div className={p('ish')}>
        <b>Run and debug</b>
      </div>
      <div className={p('idbg-cfg')}>
        {file ? <FileMark path={file} /> : null}
        <span className={p('grow clip')}>{file ? baseName(file) : 'Pick a .astc file'} · this project’s files</span>
      </div>
      <div className={p('row g8 idbg-b')}>
        <Btn kind="subtle grow" disabled={!file || b.busy} onClick={onRun}>
          <G d={PLAY} s={13} />
          <span style={{ marginLeft: 6 }}>Run</span>
        </Btn>
        <Btn kind="subtle grow" disabled={!file || b.busy} onClick={onDebug}>
          <G d="M8 6V4M16 6V4M5 10h14M6 10v6a6 6 0 0 0 12 0v-6M3 14h3M18 14h3" s={13} />
          <span style={{ marginLeft: 6 }}>Debug</span>
        </Btn>
      </div>
      {paused || done ? (
        <>
          <div className={p('idbg-st')}>
            {paused ? (
              <>
                <b>Paused at line {paused.line}</b>
                <small className={p('muted')}>Waiting for your yes: “{paused.question}”</small>
                <div className={p('row g8')} style={{ marginTop: 8 }}>
                  <Btn kind="subtle sm grow" disabled={b.busy} onClick={() => void b.answer(true)}>
                    Yes, Go on
                  </Btn>
                  <Btn kind="subtle sm grow" disabled={b.busy} onClick={() => void b.answer(false)}>
                    No
                  </Btn>
                  <Btn kind="ghost sm" onClick={() => b.stop()}>
                    Stop
                  </Btn>
                </div>
              </>
            ) : (
              <>
                <b>Finished</b>
                <small className={p('muted')}>{run!.answers ? 'No more asks' : 'No ask was reached'}</small>
              </>
            )}
          </div>
          <div className={p('ish2')}>Call stack</div>
          <div className={p('icm')}>
            <code>{run!.result!.who || 'main'}.main</code>
            <span className={p('grow')} />
            <small className={p('muted num')}>{paused?.line ?? ''}</small>
          </div>
          <div className={p('ish2')}>What happened so far</div>
          {run!.result!.receipts.length ? (
            run!.result!.receipts.map((r, i) => (
              <div key={i} className={p('icm')}>
                <code>{r.action}</code>
                <span className={p('grow clip muted')}>{r.detail}</span>
              </div>
            ))
          ) : (
            <p className={p('muted ishint')}>Nothing yet</p>
          )}
          <div className={p('ish2')}>
            Variables <span className={p('tag')}>Later</span>
          </div>
          <p className={p('muted ishint')}>Values of every name at the paused line come with the language server</p>
        </>
      ) : (
        <p className={p('muted ishint')}>Debug runs on a copy of this project’s files and pauses at the first ask, so you can see what the agent did before it needs a yes. Nothing real is paid or sent</p>
      )}
    </>
  );
}

export function TestSide({ session: s, path }: { session: CodeSession; path: string | null }): JSX.Element {
  const b = s.bench;
  const file = path && isAstac(path) ? path : null;
  const list = b.tests?.path === file ? b.tests?.list : null;
  const passed = list?.filter((t) => t.ok).length ?? 0;
  if (!file) {
    return (
      <div className={p('vpad')}>
        <p className={p('muted ishint')}>Open a .astc file to run its tests</p>
      </div>
    );
  }
  return (
    <div className={p('vpad')}>
      <div className={p('row g8')}>
        <Btn kind="subtle grow" disabled={b.busy} onClick={() => void runTests(s, file)}>
          <G d={PLAY} s={12} />
          <span style={{ marginLeft: 6 }}>Run Tests</span>
        </Btn>
        {list ? (
          <small className={p(passed === list.length ? 'num' : 'errt num')}>
            {passed} of {list.length} passed
          </small>
        ) : null}
      </div>
      {list ? (
        list.map((t) => (
          <div key={t.name} className={p('ltest', t.ok ? 'pass' : 'fail')}>
            <div className={p('row g8')}>
              <G {...(t.ok ? { d: OK } : { i: 'x' as const })} s={16} />
              <b className={p('grow')}>{t.name}</b>
            </div>
            {t.sum ? <small className={p('muted num')}>{t.sum}</small> : null}
            <div className={p('ltc')}>
              {t.checks.map(([c, ok]) => (
                <div key={c} className={ok ? undefined : p('bad')}>
                  {ok ? '✓' : '✗'} {c}
                </div>
              ))}
            </div>
          </div>
        ))
      ) : (
        <div className={p('lempty muted')}>Runs the tests written in this file, then runs it three times on a copy of this project’s files, answering every ask a set way, and checks the rules held. Nothing real is paid or sent</div>
      )}
    </div>
  );
}
export async function runTests(s: CodeSession, path: string): Promise<void> {
  const list = await s.bench.test(path);
  if (list.length) s.note(`${list.filter((t) => t.ok).length} of ${list.length} tests passed`);
}

/* ---------------------------- packages ---------------------------- */

type Shown = 'All' | 'Astac' | CodeLang;
const LANG_OF: Record<string, Shown> = { astc: 'Astac', py: 'Python', ts: 'TypeScript', tsx: 'TypeScript', js: 'TypeScript', jsx: 'TypeScript', json: 'TypeScript', rs: 'Rust', go: 'Go' };
const LANGS: readonly CodeLang[] = ['Python', 'TypeScript', 'Rust', 'Go'];

export function PackSide({ session: s, path, onStore }: { session: CodeSession; path: string | null; onStore: () => void }): JSX.Element {
  const [picked, setPicked] = useState<Shown | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ key: string; packages: CodePackage[]; problem: string | null } | null>(null);
  const [files, setFiles] = useState<Record<string, string>>({});
  const lang = picked ?? LANG_OF[/\.(\w+)$/.exec(path ?? '')?.[1]?.toLowerCase() ?? ''] ?? 'TypeScript';
  const ask = q.trim();
  const key = `${lang} ${ask}`;

  /* What the project's own lists say it has. */
  const rev = s.status?.files.length ?? 0;
  const read = async (): Promise<void> => {
    const out: Record<string, string> = {};
    for (const f of Object.values(MANIFEST)) {
      const open = s.docs.get(f)?.model?.getValue();
      const text = open ?? (s.place ? (await s.ask('code.read', { path: f }).catch(() => null))?.text : null);
      if (text != null) out[f] = text;
    }
    setFiles(out);
  };
  useEffect(() => void read(), [s, rev]);

  useEffect(() => {
    if (lang === 'Astac' || !ask) return undefined;
    let live = true;
    const t = setTimeout(() => {
      const all = lang === 'All' ? LANGS : [lang];
      void Promise.allSettled(all.map((l) => s.actions.transport.request('code.packages', { lang: l, q: ask }))).then((r) => {
        if (!live) return;
        const ok = r.flatMap((x) => (x.status === 'fulfilled' ? x.value.packages : []));
        const bad = r.find((x): x is PromiseRejectedResult => x.status === 'rejected');
        setFound({ key, packages: ok, problem: !ok.length && bad ? (bad.reason instanceof Error ? bad.reason.message : String(bad.reason)) : null });
      });
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [s, lang, ask, key]);

  const mine = (lang === 'All' ? LANGS : lang === 'Astac' ? [] : [lang]).flatMap((l) => installed(l, files[MANIFEST[l]] ?? ''));
  const rows = ask ? (found?.key === key ? found.packages : null) : mine;
  const change = async (x: CodePackage, on: boolean): Promise<void> => {
    const f = MANIFEST[x.lang];
    const was = files[f] ?? null;
    const doc = s.docs.get(f);
    if (doc?.dirty) return s.note(`Save ${f} first, so nothing in it is lost`);
    const next = withPackage(x, was, on);
    if (next === null) return s.note(`${f} can’t be read, so it was left as it is`);
    const write = async (text: string): Promise<void> => {
      await s.ask('code.save', { path: f, text, hash: null, over: true });
      if (s.docs.has(f)) await s.take(f);
      await s.look();
      await read();
    };
    try {
      await write(next);
      s.note(on ? `${x.name} is in ${s.root?.name ?? 'the project'}` : `${x.name} removed`, was === null ? undefined : { label: 'Undo', run: () => void write(was).catch((e: unknown) => s.say(e)) });
    } catch (err) {
      s.say(err);
    }
  };
  return (
    <>
      <label className={p('iq')}>
        <G i="search" s={14} />
        <input value={q} placeholder="Search packages" aria-label="Search packages" autoComplete="off" spellCheck={false} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className={p('co-lf')}>
        <Pick label="Language" value={lang} options={[['All', 'All Languages'], ['Astac', 'Astac'], ['Python', 'Python'], ['TypeScript', 'TypeScript'], ['Rust', 'Rust'], ['Go', 'Go']]} onPick={setPicked} />
      </div>
      {lang === 'Astac' ? (
        <None title="No Astac packages yet">There is nowhere to publish one so far. Everything the language has is built in</None>
      ) : rows === null ? (
        <p className={p('muted ishint')} role="status">
          Searching…
        </p>
      ) : rows.length ? (
        rows.map((x) => {
          const on = hasPackage(x, files[MANIFEST[x.lang]] ?? '');
          return (
            <div key={`${x.lang}${x.name}`} className={p('vpk co-pk')}>
              <span className={p('co-pi')}>{x.lang === 'Go' || x.lang === 'Rust' || x.lang === 'Python' || x.lang === 'TypeScript' ? <FileMark path={`x.${{ Go: 'go', Rust: 'rs', Python: 'py', TypeScript: 'ts' }[x.lang]}`} /> : <AstacMark size={15} />}</span>
              <span className={p('two grow')}>
                <b>{x.name}</b>
                <small className={p('muted')}>{x.about || x.version}</small>
              </span>
              <Btn kind={on ? 'sm ghost' : 'sm'} disabled={!s.root} onClick={() => void change(x, !on)}>
                {on ? 'Remove' : 'Add'}
              </Btn>
            </div>
          );
        })
      ) : (
        <p className={p('muted ishint')}>
          {found?.key === key && found.problem ? found.problem : ask ? (lang === 'Python' || lang === 'Go' ? `Nothing by that name. ${lang === 'Go' ? 'Go' : 'Python'} packages are found by their whole name` : 'Nothing by that name') : s.root ? 'None in this project yet. Search to add one' : 'Search to see what there is'}
        </p>
      )}
      <Btn kind="ghost vpad-b" onClick={onStore}>
        More in the Store
      </Btn>
    </>
  );
}
function installed(lang: CodeLang, text: string): CodePackage[] {
  const row = (name: string, version: string): CodePackage => ({ name, version, about: '', lang });
  if (lang === 'TypeScript') {
    try {
      const j = JSON.parse(text || '{}') as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      return Object.entries({ ...j.dependencies, ...j.devDependencies }).map(([n, v]) => row(n, String(v)));
    } catch {
      return [];
    }
  }
  if (lang === 'Python') return [...text.matchAll(/^([A-Za-z0-9][\w.-]*)\s*(?:\[[^\]]*\])?\s*((?:[=<>~!]=?[^\s#;]+)?)/gm)].map((m) => row(m[1]!, m[2] ?? ''));
  if (lang === 'Rust') return [...(/^\[dependencies\]\s*$([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(text)?.[1] ?? '').matchAll(/^([\w-]+)\s*=\s*(.+)$/gm)].map((m) => row(m[1]!, m[2]!.replace(/^"|"$/g, '')));
  return [...text.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[a-z]+\/[\w./~-]+)\s+(v\S+)/gm)].map((m) => row(m[1]!, m[2]!));
}
