import { useEffect, useState } from 'react';
import type { CodeLang, CodePackage, CodeWay } from '@harness/core';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { AstacMark, FileMark, None } from './parts.js';
import type { Tested } from './bench.js';
import { hasPackage, MANIFEST, withPackage } from './packages.js';
import { baseName, isAstac, type CodeSession } from './session.js';

/** Testing, and Packages. Run and Debug is in Debug.tsx. */

const PLAY = 'M7 5v14l11-7z';
const OK = 'M5 12l5 5L20 7';

const PLAIN = 'Written in this file';

export function TestSide({ session: s, path, onWay }: { session: CodeSession; path: string | null; onWay: (way: CodeWay) => void }): JSX.Element {
  const b = s.bench;
  const file = path && isAstac(path) ? path : null;
  const list = b.tests?.path === file ? b.tests?.list : null;
  const passed = list?.filter((t) => t.ok).length ?? 0;
  const own = list?.filter((t) => t.sum === PLAIN) ?? [];
  const tried = list?.filter((t) => t.sum !== PLAIN) ?? [];
  const ways = s.programs.ways.filter((w) => w.kind === 'test');
  const row = (t: Tested): JSX.Element => (
    <li key={t.name} className={t.ok ? 'code-t ok' : 'code-t no'}>
      <G {...(t.ok ? { d: OK } : { i: 'x' as const })} s={16} />
      <div>
        <b>{t.name}</b>
        {t.sum && t.sum !== PLAIN ? <small className={p('num')}>{t.sum}</small> : null}
        {t.checks.filter(([, ok]) => !ok).map(([c]) => (
          <small key={c} className={p('errt')}>
            {t.sum === PLAIN ? c : `Not so: ${c}`}
          </small>
        ))}
        {t.checks.some(([, ok]) => ok) ? <small>{t.checks.filter(([, ok]) => ok).map(([c]) => c).join('. ')}</small> : null}
      </div>
    </li>
  );
  return (
    <div className="code-side">
      {file ? (
        <>
          <Btn kind="white" disabled={b.busy} onClick={() => void runTests(s, file)}>
            <G d={PLAY} s={14} />
            <span>{b.busy ? 'Running…' : 'Run Tests'}</span>
          </Btn>
          {list ? (
            <div className={passed === list.length ? 'code-sum ok' : 'code-sum no'} role="status">
              <b className={p('num')}>
                {passed} of {list.length} passed
              </b>
              <span aria-hidden="true">
                <i style={{ width: `${(passed / Math.max(1, list.length)) * 100}%` }} />
              </span>
            </div>
          ) : (
            <p className="code-hint">Runs the tests written in this file. Then it runs the file three times on a copy of this project, answering every ask a set way, and checks the rules held. Nothing real is paid or sent</p>
          )}
          {own.length ? (
            <section>
              <h3>In {baseName(file)}</h3>
              <ul className="code-ts">{own.map(row)}</ul>
            </section>
          ) : null}
          {tried.length ? (
            <section>
              <h3>Tried with set answers</h3>
              <ul className="code-ts">{tried.map(row)}</ul>
            </section>
          ) : null}
        </>
      ) : null}
      {ways.length ? (
        <section>
          <h3>This project’s tests</h3>
          <ul className="code-ways">
            {ways.map((w) => (
              <li key={w.id}>
                <div>
                  <b>{w.label}</b>
                  <small title={w.note}>{w.missing ?? w.note}</small>
                </div>
                <Btn kind="subtle" disabled={Boolean(w.missing) || s.programs.starting} aria-label={`Run ${w.label}`} onClick={() => onWay(w)}>
                  <G d={PLAY} s={13} />
                  <span>Run</span>
                </Btn>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!file && !ways.length ? (
        <None title="No tests here yet">Open a .astc file to run the tests in it. Tests a project runs with npm, Python, Cargo or Go show here too</None>
      ) : null}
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

export function PackSide({ session: s, path, onStore }: { session: CodeSession; path: string | null; onStore: (lang: Shown) => void }): JSX.Element {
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
        <None title="Astac packages are in the Store">Dates, tables, exact money and more, a cookbook to start from, and whole agents to open and change. What the language itself needs is built in</None>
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
      <Btn kind="ghost vpad-b" onClick={() => onStore(lang)}>
        {lang === 'Astac' ? 'Open the Store' : 'More in the Store'}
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
