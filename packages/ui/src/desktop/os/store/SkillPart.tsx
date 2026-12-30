import { useEffect, useRef, useState } from 'react';
import type { ReplayReport, Skill, SkillVersion } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { changeLine, versionWho } from '../../../components/SkillHistory.js';
import { copyText } from '../../../lib/clipboard.js';
import { formatCents, formatRelative } from '../../../lib/format.js';
import { BotSigil } from '../../../components/Sigil.js';
import { G, p } from '../../p.js';
import { Btn, Pick, Sure, Toggle } from '../../parts.js';
import { Blk } from './parts.js';

/** Which agents follow it. */
export function SkillAgents({ skill }: { skill: Skill }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  return (
    <Blk id="who" title="Who Follows It" note="From its next message">
      <div className={p('gl')}>
        {bots.length === 0 ? <div className={p('gl-r muted')}>No agents yet. The first one you make can have it</div> : null}
        {bots.map((b) => {
          const on = b.skillIds.includes(skill.id);
          return (
            <div key={b.id} className={p('gl-r')}>
              <BotSigil id={b.id} name={b.name} size={28} />
              <span className={p('grow')}>{b.name}</span>
              <Toggle on={on} label={`${b.name} follows ${skill.title}`} onChange={() => void actions.updateBot(b.id, { skillIds: on ? b.skillIds.filter((x) => x !== skill.id) : [...b.skillIds, skill.id] })} />
            </div>
          );
        })}
      </div>
    </Blk>
  );
}

/** What it says, to read and to change. Nothing is saved until you press Save, and the old words stay in its versions. */
export function SkillWords({ skill }: { skill: Skill }): JSX.Element {
  const actions = useActions();
  const [title, setTitle] = useState(skill.title);
  const [when, setWhen] = useState(skill.description);
  const [body, setBody] = useState(skill.body);
  const [busy, setBusy] = useState(false);
  const dirty = title !== skill.title || when !== skill.description || body !== skill.body;
  const was = useRef(dirty);
  was.current = dirty;
  /* Changed somewhere else: shown here too, unless something is being typed. */
  useEffect(() => {
    if (was.current) return;
    setTitle(skill.title);
    setWhen(skill.description);
    setBody(skill.body);
  }, [skill.title, skill.description, skill.body]);
  const save = async (): Promise<void> => {
    setBusy(true);
    const named = title.trim() === skill.title || (await actions.renameSkill(skill.id, skill.slug, title.trim()));
    const kept = named && ((when === skill.description && body === skill.body) || (await actions.updateSkill(skill.id, { body, description: when })));
    setBusy(false);
    if (kept) actions.store.toast('info', `${title.trim()} saved`);
  };
  return (
    <Blk
      id="words"
      title="What It Says"
      note="The words agents follow. Change any of them"
      end={
        <Btn
          kind="sm ghost"
          onClick={() =>
            void actions.exportSkill(skill.id).then(async (f) => {
              if (f) actions.store.toast('info', (await copyText(f.text)) ? 'Copied, as a SKILL.md' : 'Couldn’t copy it');
            })
          }
        >
          Copy It
        </Btn>
      }
    >
      <div className="os-fields">
        <label className={p('fld')}>
          <span>Name</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className={p('fld')}>
          <span>When to use it</span>
          <input value={when} placeholder="What it’s for, in one line" onChange={(e) => setWhen(e.target.value)} />
          <small className={p('muted')}>An agent reads this line to decide. Without it, it rarely uses the rest</small>
        </label>
        <label className={p('fld')}>
          <span>What to do</span>
          <textarea className="os-words" rows={16} spellCheck={false} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <span className={p('row g8')}>
          <small className={p('muted grow')}>{dirty ? 'Not saved yet' : ''}</small>
          {dirty ? (
            <Btn
              kind="ghost"
              onClick={() => {
                setTitle(skill.title);
                setWhen(skill.description);
                setBody(skill.body);
              }}
            >
              Put It Back
            </Btn>
          ) : null}
          <Btn kind="white" disabled={!dirty || busy || !title.trim()} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </Btn>
        </span>
      </div>
      <TryIt skill={skill} body={body} />
    </Blk>
  );
}

/** The changed words against a few jobs already done, with nothing real happening. */
function TryIt({ skill, body }: { skill: Skill; body: string }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const users = state.bots.filter((b) => !b.archived && b.skillIds.includes(skill.id));
  const [id, setId] = useState(users[0]?.id ?? '');
  const bot = users.find((b) => b.id === id) ?? users[0];
  const [left, setLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<ReplayReport | null>(null);
  useEffect(() => {
    let live = true;
    if (bot) void actions.ask('replay.budget', { botId: bot.id }).then((r) => live && r && setLeft(r.leftUsd));
    return () => {
      live = false;
    };
  }, [actions, bot?.id, said]);
  if (!bot || body === skill.body) return null;
  return (
    <div className={p('gl')} style={{ marginTop: 12 }}>
      <div className={p('gl-r')}>
        <span className={p('two grow')}>
          <span>Try your change first</span>
          <small className={p('muted')}>
            {busy ? 'Doing past jobs again, as practice. This can take a minute' : said ? (said.note ?? `Your change was better in ${said.better}, worse in ${said.worse}, and the same in ${said.ties}. Nothing was saved`) : `Up to 3 of ${bot.name}’s past jobs, with and without your change. Nothing real happens${left === null ? '' : `. ${formatCents(left)} left to learn with today`}`}
          </small>
        </span>
        {users.length > 1 ? <Pick label="Try with" value={bot.id} options={users.map((b) => [b.id, b.name] as const)} onPick={setId} /> : null}
        <Btn
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setSaid(null);
            void actions
              .ask('replay.run', { botId: bot.id, change: { kind: 'skill', skillId: skill.id, body } })
              .then((r) => r && setSaid(r))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? 'Trying…' : 'Try It'}
        </Btn>
      </div>
    </div>
  );
}

/** Every version it has had. Putting one back makes a new one, so nothing is ever lost. */
export function SkillVersions({ skill }: { skill: Skill }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const [all, setAll] = useState<SkillVersion[] | null>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [sure, setSure] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void actions.ask('skill.versions', { skillId: skill.id }).then((r) => live && r && setAll(r.versions));
    return () => {
      live = false;
    };
  }, [actions, skill.id, skill.currentVersion]);
  const now = skill.currentVersion ?? all?.[0]?.n ?? null;
  useEffect(() => {
    setDiff(null);
    if (open === null || now === null || open === now) return undefined;
    let live = true;
    void actions.ask('skill.diff', { skillId: skill.id, a: open, b: now }).then((r) => live && r && setDiff(r.diff));
    return () => {
      live = false;
    };
  }, [actions, skill.id, open, now]);
  if (!all || all.length === 0) return null;
  const by = new Map(all.map((v) => [v.n, v]));
  const back = (n: number): void =>
    void actions.ask('skill.restore', { skillId: skill.id, n }).then((r) => {
      if (!r) return;
      actions.store.handle('skill.updated', { skill: r.skill });
      actions.store.toast('info', `Version ${n} is back, as version ${r.version.n}`);
      setOpen(null);
    });
  return (
    <Blk id="versions" title="What’s New" end={all.length > 2 ? <button type="button" className={p('link')} onClick={() => setMore(!more)}>{more ? 'Show Less' : 'Version History'}</button> : null}>
      {(more ? all : all.slice(0, 2)).map((v, i) => (
        <div key={v.id} className={p('st-vr', i > 0 && 'old')}>
          <div className={p('row g8')}>
            <b className={p('num')}>
              Version {v.n}
              {v.n === now ? ' · in use' : ''}
            </b>
            <span className={p('grow')} />
            <small className={p('muted')}>
              {versionWho(v, state.bots, state.access?.you.name ?? null)} · {formatRelative(v.createdAt)}
            </small>
          </div>
          <p className={p('muted')}>{changeLine(by.get(v.n - 1), v)}</p>
          {v.n !== now ? (
            <span className={p('row g12')}>
              <button type="button" className={p('link')} onClick={() => setOpen(open === v.n ? null : v.n)}>
                {open === v.n ? 'Hide What Changed' : 'See What Changed'}
              </button>
              <button type="button" className={p('link')} onClick={() => setSure(v.n)}>
                Put It Back
              </button>
            </span>
          ) : null}
          {open === v.n ? (
            <pre className={p('st-src')}>
              {diff === null
                ? 'Comparing…'
                : diff.trim() === ''
                  ? 'Only its name or its line changed'
                  : diff.split('\n').map((l, k) => (
                      <div key={k} className={p('lline')} data-d={l.startsWith('+') ? 'in' : l.startsWith('-') ? 'out' : undefined}>
                        {l || ' '}
                      </div>
                    ))}
            </pre>
          ) : null}
        </div>
      ))}
      {sure !== null ? (
        <Sure title={`Put Version ${sure} Back?`} yes="Put It Back" onYes={() => back(sure)} onClose={() => setSure(null)}>
          Its words are saved as a new version, so what’s there now stays in the list
        </Sure>
      ) : null}
    </Blk>
  );
}

/** Your own way of working: written here, or dropped in as a file. */
export function OwnSkill({ onMade }: { onMade: (skill: Skill) => void }): JSX.Element {
  const actions = useActions();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [warn, setWarn] = useState<string[]>([]);
  const add = async (body: string, from: { sourcePath?: string; slugHint?: string } = {}): Promise<void> => {
    if (!body.trim() || busy) return;
    setBusy(true);
    const r = await actions.addSkill(body, from);
    setBusy(false);
    if (!r) return;
    setWarn(r.warnings);
    actions.store.toast('info', `${r.skill.title} ${r.replaced ? 'has the new words' : 'is here. Pick who follows it'}`);
    if (r.warnings.length === 0) onMade(r.skill);
  };
  const drop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    // A playbook's folder has other files beside it, so the right one is picked by its name.
    const file = files.find((f) => f.name.toLowerCase() === 'skill.md') ?? (files.length === 1 && /\.md$/i.test(files[0]!.name) ? files[0] : undefined);
    if (!file) return actions.store.toast('info', 'There’s no SKILL.md in that. Drop the file itself, or paste its words');
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    await add(await file.text(), { sourcePath: rel || file.name, ...(rel.includes('/') ? { slugHint: rel.split('/')[0]! } : {}) });
  };
  return (
    <div className={`${p('st-box st-form')}${over ? ' os-over' : ''}`} onDragOver={(e) => (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)} onDrop={(e) => void drop(e)}>
      <label className={p('fld')}>
        <span>Its words</span>
        <textarea rows={12} spellCheck={false} value={text} placeholder={'---\nname: how-we-reply\ndescription: "How we answer customers, and when to use it."\n---\n\nWrite what to do here, or drop a SKILL.md anywhere on this box'} onChange={(e) => setText(e.target.value)} />
      </label>
      {warn.map((w) => (
        <small key={w} className={p('mk-warn')}>
          <G i="warn" s={13} />
          <span>{w}</span>
        </small>
      ))}
      <div className={p('row g8')}>
        <small className={p('muted grow')}>It stays on this computer, and works with every model</small>
        <Btn kind="white" disabled={!text.trim() || busy} onClick={() => void add(text)}>
          {busy ? 'Adding…' : 'Add It'}
        </Btn>
      </div>
    </div>
  );
}
