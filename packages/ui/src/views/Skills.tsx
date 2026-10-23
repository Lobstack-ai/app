import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReplayReport, Skill, SkillLibraryEntry } from '@harness/core';
import { formatReplayUsd } from '@harness/core';
import { SKILL_CATEGORIES, SKILL_CATEGORY_LABELS } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Check, Plus, Spinner, Trash, Pencil, ArrowOut, Page } from '../components/Icon.js';
import { Confirm, OverflowMenu } from '../components/Menu.js';
import { SkeletonCards } from '../components/Skeleton.js';
import { EmptyState } from '../components/EmptyState.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import { SkillHistory } from '../components/SkillHistory.js';
import { Select } from '../components/Select.js';
import { ReplayReportView } from '../components/ReplayReport.js';
import './views.css';

/**
 * Skills.
 *
 * The whole screen is built around one sentence: the copy is the install.
 * A skill is a SKILL.md, so adding one is pasting text — there is no account to
 * link, no OAuth round trip, and nothing to authorise. That is the difference
 * from Connectors, and the two screens are deliberately not symmetrical: this
 * one leads with a textarea, because pasting is the act.
 *
 * It also means a skill works on every engine. Nothing here calls the Gateway,
 * so a workspace running `copilot` or `mock` gets skills too. Gating portable
 * Markdown behind a Lobstack sign-in would make the one genuinely portable
 * thing in the product non-portable.
 */

/* ------------------------------------------------------------------ */
/* One installed skill                                                 */
/* ------------------------------------------------------------------ */

function SkillRow({ skill }: { skill: Skill }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(skill.title);
  const [slug, setSlug] = useState(skill.slug);
  const [open, setOpen] = useState(false);

  const users = state.bots.filter((b) => !b.archived && b.skillIds.includes(skill.id));

  if (confirming) {
    return (
      <li className="conn conn--confirming">
        <Confirm
          text={
            <>
              Remove <strong>{skill.title}</strong>?{' '}
              {users.length > 0 ? (
                <>
                  {users.length === 1 ? 'One agent uses it' : `${users.length} agents use it`} (
                  {users.map((b) => b.name).join(', ')}) and will stop following it on its next run.{' '}
                </>
              ) : null}
              It is only text, so if you have the file you can paste it back.
            </>
          }
          confirmLabel="Remove skill"
          working={removing}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setRemoving(true);
            void actions.removeSkill(skill.id).then((ok) => {
              setRemoving(false);
              setConfirming(false);
              if (ok) actions.store.toast('info', `${skill.title} removed.`);
            });
          }}
        />
      </li>
    );
  }

  return (
    <li className="skill">
      <div className="skill__head">
        <button
          type="button"
          className="skill__name"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
        >
          {skill.title}
        </button>
        <span className="skill__slug">{skill.slug}</span>
        <span className="skill__meta">
          {skill.source === 'folder'
            ? 'from a folder'
            : skill.source === 'thread'
              ? 'distilled from a thread'
              : skill.source === 'starter'
                ? 'shipped with the app'
                : 'pasted'}
          {skill.version ? ` · v${skill.version}` : ''}
          {users.length > 0
            ? ` · ${users.length === 1 ? '1 agent' : `${users.length} agents`}`
            : ' · not used yet'}
        </span>
        <OverflowMenu
          items={[
            {
              label: 'Rename',
              glyph: <Pencil />,
              onSelect: () => {
                setTitle(skill.title);
                setSlug(skill.slug);
                setEditing(true);
              },
            },
            {
              label: 'Copy SKILL.md',
              glyph: <ArrowOut />,
              onSelect: () => {
                void actions.exportSkill(skill.id).then((file) => {
                  if (!file) return;
                  void navigator.clipboard
                    .writeText(file.text)
                    .then(() => actions.store.toast('info', `${file.filename} copied.`))
                    .catch(() => actions.store.toast('warn', 'Could not reach the clipboard.'));
                });
              },
            },
            { label: 'Remove', glyph: <Trash />, danger: true, onSelect: () => setConfirming(true) },
          ]}
        />
      </div>

      {skill.description ? <p className="skill__desc">{skill.description}</p> : null}

      {editing ? (
        <form
          className="skill__rename"
          onSubmit={(e) => {
            e.preventDefault();
            void actions.renameSkill(skill.id, slug, title).then((ok) => {
              if (ok) setEditing(false);
            });
          }}
        >
          <label className="stack">
            <span className="label">Title</span>
            <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="stack">
            <span className="label">Name</span>
            <input className="field field--mono" value={slug} onChange={(e) => setSlug(e.target.value)} />
          </label>
          <div className="skill__rename-actions">
            <button type="button" className="btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary">
              Save
            </button>
          </div>
        </form>
      ) : null}

      {open ? <SkillBody skill={skill} /> : null}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Changing what one says                                             */
/* ------------------------------------------------------------------ */

/**
 * The body and the description, editable.
 *
 * WHAT WAS WRONG. This was `<pre className="skill__body">{skill.body}</pre>` --
 * the text a bot follows on every turn, rendered read-only, with no way to
 * correct it except Copy SKILL.md, edit the file somewhere else, and paste it
 * back so `upsert` replaced it by slug. M2.2 said "the user edits the markdown
 * before it is saved" and that clause never shipped; this is it.
 *
 * It matters for the reason `profileMd` is markdown rather than embeddings: a
 * memory nobody can correct is a hidden vector store with extra steps. A skill
 * that tells a bot to do the wrong thing was, until now, only fixable by people
 * who thought to look in an overflow menu for an export.
 *
 * DESCRIPTION IS HERE AND NOT IN RENAME, deliberately. It is the field the model
 * matches on to decide whether a skill applies, and it was unwritable ANYWHERE
 * in the app -- while `distilSkill` ships every distilled skill with an empty
 * one on purpose, because choosing when to reach for something needs judgment a
 * transcript does not contain. So every skill a bot distilled was inert, and the
 * only fix was the round trip this removes. Rename stays what it is: identity.
 *
 * DIRTY STATE RATHER THAN SAVE-ON-BLUR. Settings saves a field when you leave
 * it, which suits a one-line input. A body is long enough to scroll away from
 * and to change your mind about, so it gets an explicit Save and a Revert, and
 * says out loud that it has unsaved changes.
 */
function SkillBody({ skill }: { skill: Skill }): JSX.Element {
  const actions = useActions();
  const [body, setBody] = useState(skill.body);
  const [description, setDescription] = useState(skill.description);
  const [saving, setSaving] = useState(false);

  /*
   * Follow the stored skill when it changes underneath -- another window, a
   * re-paste, a distillation -- but only while there is nothing unsaved. The
   * alternative of always following would discard what somebody is typing, and
   * the alternative of never following would keep showing a body that no longer
   * exists and then save it back over the real one.
   */
  const dirty = body !== skill.body || description !== skill.description;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (dirtyRef.current) return;
    setBody(skill.body);
    setDescription(skill.description);
  }, [skill.body, skill.description]);

  const save = (): void => {
    setSaving(true);
    void actions
      .updateSkill(skill.id, { body, description })
      .then((ok) => {
        if (ok) actions.store.toast('info', `${skill.title} updated.`);
      })
      .finally(() => setSaving(false));
  };

  return (
    <div className="skill__edit">
      <label className="stack">
        <span className="label">When to use it</span>
        <input
          className="field"
          value={description}
          placeholder="what this is for, in one line"
          onChange={(e) => setDescription(e.currentTarget.value)}
        />
      </label>
      <p className="hint">
        This is what an agent matches on to decide whether the skill applies. Without it the skill
        is much less likely to fire.
      </p>

      <label className="stack">
        <span className="label">Instructions</span>
        <textarea
          className="field skill__body-edit"
          value={body}
          rows={16}
          spellCheck={false}
          onChange={(e) => setBody(e.currentTarget.value)}
        />
      </label>

      <div className="skill__rename-actions">
        {dirty ? <span className="hint">Unsaved changes.</span> : null}
        <button
          type="button"
          className="btn"
          disabled={!dirty || saving}
          onClick={() => {
            setBody(skill.body);
            setDescription(skill.description);
          }}
        >
          Revert
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!dirty || saving}
          onClick={save}
        >
          {saving ? <Spinner /> : null}
          Save
        </button>
      </div>

      <TestEdit skill={skill} body={body} />
      <SkillHistory skill={skill} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Test an edit (bots that learn, step 3)                              */
/* ------------------------------------------------------------------ */

/**
 * Runs the unsaved instructions against a few of a bot's past jobs, in Dry
 * Run, next to the saved ones, and shows which did better. The editor above
 * IS the scratch copy: testing reads it and writes nothing, and Save stays a
 * separate press that makes a new version.
 */
function TestEdit({ skill, body }: { skill: Skill; body: string }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const users = state.bots.filter((b) => !b.archived && b.skillIds.includes(skill.id));
  const [botId, setBotId] = useState<string | null>(users[0]?.id ?? null);
  const bot = users.find((b) => b.id === botId) ?? users[0];
  const [budget, setBudget] = useState<{ leftUsd: number; budgetUsd: number } | null>(null);
  const [testing, setTesting] = useState(false);
  const [report, setReport] = useState<ReplayReport | null>(null);

  useEffect(() => {
    if (!bot) return;
    let live = true;
    void actions.ask('replay.budget', { botId: bot.id }).then((r) => {
      if (live && r) setBudget(r);
    });
    return () => {
      live = false;
    };
  }, [actions, bot, report]);

  const changed = body !== skill.body;
  const test = (): void => {
    if (!bot) return;
    setTesting(true);
    setReport(null);
    void actions
      .ask('replay.run', { botId: bot.id, change: { kind: 'skill', skillId: skill.id, body } })
      .then((r) => {
        if (r) setReport(r);
      })
      .finally(() => setTesting(false));
  };

  return (
    <section className="skill-test" aria-label="Test this edit">
      <div className="skill-test__row">
        <div className="skill-test__copy">
          <h4 className="skill-history__title">Test this edit</h4>
          <p className="hint">
            {!bot
              ? 'No agent uses this skill yet, so there are no past jobs to test against.'
              : `Runs up to 3 of ${bot.name}'s past jobs again in Dry Run, with and without your edit. Nothing real happens, and nothing is saved.`}
            {bot && budget ? ` ${formatReplayUsd(budget.leftUsd)} left of today's ${formatReplayUsd(budget.budgetUsd)} learning budget.` : ''}
          </p>
        </div>
        <div className="skill-test__actions">
          {users.length > 1 ? (
            <Select
              value={bot?.id ?? ''}
              ariaLabel="Test with"
              options={users.map((b) => ({ value: b.id, label: b.name }))}
              onChange={(id) => setBotId(id)}
            />
          ) : null}
          <button type="button" className="btn" disabled={!bot || !changed || testing} onClick={test}>
            {testing ? <Spinner /> : null}
            {testing ? 'Testing…' : 'Test'}
          </button>
        </div>
      </div>
      {!changed && !report ? <p className="hint">Edit the instructions above, then test them before you save.</p> : null}
      {testing ? <p className="hint">Running past jobs in Dry Run. This can take a minute.</p> : null}
      {report ? (
        <>
          <ReplayReportView report={report} candidateLabel="With your edit" />
          <p className="hint">Testing saved nothing. Press Save to keep the edit as a new version.</p>
        </>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Adding one                                                          */
/* ------------------------------------------------------------------ */

/**
 * Paste, or drop a folder.
 *
 * The drop handler looks for a SKILL.md inside whatever was dropped rather than
 * taking the first file it finds, because a real skill folder has a README and
 * often scripts beside it, and importing the README would produce a skill made
 * of the wrong file with no error anywhere.
 */
function AddSkill(): JSX.Element {
  const actions = useActions();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const depth = useRef(0);

  async function submit(body: string, opts: { sourcePath?: string; slugHint?: string } = {}) {
    if (!body.trim() || busy) return;
    setBusy(true);
    setWarnings([]);
    const result = await actions.addSkill(body, opts);
    setBusy(false);
    if (!result) return;
    setText('');
    setWarnings(result.warnings);
    actions.store.toast(
      'info',
      result.replaced ? `${result.skill.title} updated.` : `${result.skill.title} added.`,
    );
  }

  async function onDrop(e: React.DragEvent) {
    e.preventDefault();
    depth.current = 0;
    setDragging(false);

    const files = Array.from(e.dataTransfer.files);
    // Prefer an actual SKILL.md; fall back to a single dropped .md so that
    // dragging one renamed file still does the obvious thing.
    const skillFile =
      files.find((f) => f.name.toLowerCase() === 'skill.md') ??
      (files.length === 1 && files[0]?.name.toLowerCase().endsWith('.md') ? files[0] : undefined);

    if (!skillFile) {
      actions.store.toast(
        'warn',
        files.length === 0
          ? 'Nothing readable in that drop.'
          : 'No SKILL.md in there. A skill is a folder with a SKILL.md at its root.',
      );
      return;
    }

    const body = await skillFile.text();
    // `webkitRelativePath` carries the folder a dropped file came from, which is
    // the skill's own directory name and therefore its best-known slug.
    const rel = (skillFile as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    const folder = rel.includes('/') ? rel.split('/')[0] : undefined;
    await submit(body, {
      sourcePath: rel || skillFile.name,
      ...(folder ? { slugHint: folder } : {}),
    });
  }

  return (
    <div
      className={`skill-add${dragging ? ' is-dragging' : ''}`}
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current += 1;
        setDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        depth.current -= 1;
        if (depth.current <= 0) setDragging(false);
      }}
      onDrop={(e) => void onDrop(e)}
    >
      <textarea
        className="field skill-add__text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        rows={8}
        placeholder={
          '---\nname: my-skill\ndescription: "What it does, and when to use it."\n---\n\n' +
          'Paste a SKILL.md here — or drop the skill folder anywhere on this box.'
        }
      />
      <div className="skill-add__foot">
        <p className="skill-add__hint">
          No account, no credentials, no network. A skill is Markdown, so it works the same with
          every AI account.
        </p>
        <button
          type="button"
          className="btn btn--primary"
          disabled={!text.trim() || busy}
          onClick={() => void submit(text)}
        >
          {busy ? <Spinner /> : <Plus />}
          {busy ? 'Adding…' : 'Add skill'}
        </button>
      </div>

      {warnings.length > 0 ? (
        <ul className="skill-add__warn">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The library                                                         */
/* ------------------------------------------------------------------ */

/**
 * The skills that ship with the app, on shelves.
 *
 * A new workspace is seeded with a few of these, once; this is where the rest
 * live, and the only way a workspace made before a release gets the skills
 * that release added. Whether each one is "Added" is read from the skills
 * already on screen rather than from the daemon's flag, so removing one on the
 * other tab puts its Add button back without a refetch.
 */
function SkillLibrary(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [entries, setEntries] = useState<SkillLibraryEntry[] | null>(null);
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void actions.skillLibrary().then((list) => {
      if (live) setEntries(list ?? []);
    });
    return () => {
      live = false;
    };
  }, [actions]);

  const have = useMemo(() => new Set(state.skills.map((s) => s.slug)), [state.skills]);

  if (entries === null) return <SkeletonCards label="Reading the library" />;

  const add = (entry: SkillLibraryEntry): void => {
    setAdding(entry.slug);
    void actions.addSkillFromLibrary(entry.slug).then((skill) => {
      setAdding(null);
      if (skill) {
        actions.store.toast('info', `${skill.title} added. Give it to an agent in that agent’s settings.`);
      }
    });
  };

  return <SkillShelves entries={entries} have={have} adding={adding} onAdd={add} />;
}

/** The shelves themselves, without the fetching -- so a test can render them. */
export function SkillShelves({
  entries,
  have,
  adding,
  onAdd,
}: {
  entries: SkillLibraryEntry[];
  have: ReadonlySet<string>;
  adding: string | null;
  onAdd: (entry: SkillLibraryEntry) => void;
}): JSX.Element {
  /* Nineteen shelves: one at a time, or all (Brandon, 2026-10-07). */
  const [only, setOnly] = useState<string>('all');
  const present = SKILL_CATEGORIES.filter((c) => entries.some((e) => e.category === c));
  return (
    <>
      <p className="empty__note skills__lede">
        {entries.length} procedures that ship with the app. Add one here, then give it to the agents
        that do that kind of work.
      </p>
      <div className="shelfbar" role="radiogroup" aria-label="Show a shelf">
        {['all', ...present].map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={only === c}
            className={`shelfbar__btn${only === c ? ' is-on' : ''}`}
            onClick={() => setOnly(c)}
          >
            {c === 'all' ? 'All' : SKILL_CATEGORY_LABELS[c as (typeof present)[number]]}
            <span className="shelfbar__count">{c === 'all' ? entries.length : entries.filter((e) => e.category === c).length}</span>
          </button>
        ))}
      </div>
      {SKILL_CATEGORIES.filter((c) => only === 'all' || only === c).map((category) => {
        const shelf = entries.filter((e) => e.category === category);
        if (shelf.length === 0) return null;
        return (
          <section key={category} className="block" aria-label={SKILL_CATEGORY_LABELS[category]}>
            <h2 className="sect-title block__title">
              {SKILL_CATEGORY_LABELS[category]}
              <span className="block__count">{shelf.length}</span>
            </h2>
            <ul className="skill-shelf">
              {shelf.map((entry) => {
                const added = have.has(entry.slug);
                const busy = adding === entry.slug;
                return (
                  <li key={entry.slug} className="skill-card">
                    <span className="skill-card__title">{entry.title}</span>
                    <span className="skill-card__desc">{entry.description}</span>
                    <button
                      type="button"
                      className="btn btn--sm skill-card__add"
                      disabled={added || busy}
                      aria-label={added ? `${entry.title} added` : `Add ${entry.title}`}
                      onClick={() => onAdd(entry)}
                    >
                      {busy ? <Spinner /> : added ? <Check /> : <Plus />}
                      {added ? 'Added' : busy ? 'Adding…' : 'Add'}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The view                                                            */
/* ------------------------------------------------------------------ */

export function Skills(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const asked = state.view.kind === 'skills' ? state.view.tab : undefined;
  const [tab, setTab] = useState<'installed' | 'library'>(asked ?? 'installed');
  // Asked for a tab while already here (⌘K's "Browse skills" from Skills):
  // every `setView` is a new object, so this runs once per ask.
  useEffect(() => {
    if (state.view.kind === 'skills' && state.view.tab) setTab(state.view.tab);
  }, [state.view]);
  const tabSeg = useSlidingIndicator<HTMLDivElement>(tab);

  useEffect(() => {
    void actions.refreshSkills();
  }, [actions]);

  const none = state.skills.length === 0;

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">Skills</h1>
        <p className="page__sub">
          A skill is a written method for one kind of work — reviewing code, drafting a reply,
          closing the month. Give one to an agent in its settings and it follows it every time. A
          connector lets an agent reach an app; a skill teaches it how to do the job.
        </p>
      </header>

      <div className="page__body">
        <div className="segmented skills__tabs" role="radiogroup" aria-label="Show" ref={tabSeg}>
          {(
            [
              ['installed', none ? 'Installed' : `Installed (${state.skills.length})`],
              ['library', 'Library'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={tab === id}
              className={`segmented__btn${tab === id ? ' is-on' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'library' ? (
          <SkillLibrary />
        ) : (
          <>
            {/*
              With nothing installed, the empty state comes first and points at
              the ready-made ones; pasting a SKILL.md is the advanced way in,
              so it follows rather than leads.
            */}
            {none ? (
              <section className="block">
                <EmptyState
                  tight
                  glyph={<Page />}
                  title="No skills yet."
                  note="A skill is a written method an agent follows for one kind of work, so you don’t have to explain it every time."
                  action={
                    <button type="button" className="btn btn--sm" onClick={() => setTab('library')}>
                      Browse ready-made skills
                    </button>
                  }
                />
              </section>
            ) : null}

            <section className="block">
              <h2 className="sect-title block__title">{none ? 'Or paste your own' : 'Add a skill'}</h2>
              <AddSkill />
            </section>

            {none ? null : (
              <section className="block">
                <h2 className="sect-title block__title">{`Installed (${state.skills.length})`}</h2>
                <ul className="conn-list">
                  {state.skills.map((skill) => (
                    <SkillRow key={skill.id} skill={skill} />
                  ))}
                </ul>
                <p className="hint">
                  More ship with the app.{' '}
                  <button type="button" className="linkish" onClick={() => setTab('library')}>
                    Browse the library
                  </button>
                </p>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
