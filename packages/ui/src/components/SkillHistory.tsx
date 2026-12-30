import { useEffect, useState } from 'react';
import { diffLines, type Bot, type Skill, type SkillVersion } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import { Confirm } from './Menu.js';
import { DiffView } from './DiffView.js';
import { Spinner } from './Icon.js';
import { Select } from './Select.js';
import './skillHistory.css';

/**
 * A skill's history (bots that learn, step 3).
 *
 * Every change to what a skill says is kept as a version: the editor, a bot's
 * Save as skill, a pack, a shared workspace, a restore. This lists them, shows
 * what changed between any two, and puts an old one back -- as a new version,
 * so putting one back is itself undoable and nothing is ever lost.
 *
 * No red anywhere: a removed line is struck through and quiet (`DiffView`'s
 * quiet tone). Taking words out of a skill is often the fix, not a failure.
 */

/** Who or what made a version, in the words the list shows. */
export function versionWho(
  v: Pick<SkillVersion, 'source' | 'createdBy'>,
  bots: Pick<Bot, 'id' | 'name'>[],
  /** The name this window is signed in as (the owner, or a person on a shared server). */
  me: string | null = null,
): string {
  const bot = v.createdBy ? bots.find((b) => b.id === v.createdBy) : undefined;
  switch (v.source) {
    case 'user':
      return v.createdBy && !bot && v.createdBy !== me ? v.createdBy : 'You';
    case 'distill':
      return bot ? `Distilled by ${bot.name}` : 'Distilled';
    case 'restore':
      return 'Restored';
    case 'improvement':
      return 'Improvement';
    case 'import':
      return 'Imported';
  }
}

/**
 * The first line of what changed from `prev` to `cur`: the first line added,
 * else the first removed, else what else moved. For the list, so a person can
 * find "the one where it learned to sign off" without opening each.
 */
export function changeLine(prev: SkillVersion | undefined, cur: SkillVersion): string {
  if (!prev) return firstWords(cur.body.split('\n').find((l) => l.trim()) ?? '') || 'First version';
  for (const op of diffLines(prev.body.split('\n'), cur.body.split('\n'))) {
    if (op.op === '+' && op.line.trim()) return firstWords(op.line);
  }
  for (const op of diffLines(prev.body.split('\n'), cur.body.split('\n'))) {
    if (op.op === '-' && op.line.trim()) return `Removed: ${firstWords(op.line)}`;
  }
  if (prev.description !== cur.description) return 'Changed when to use it';
  if (prev.title !== cur.title) return `Renamed to ${cur.title}`;
  return 'Same words as before';
}

function firstWords(line: string): string {
  const t = line.replace(/^[\s#>*\-+]+/, '').trim();
  return t.length > 90 ? `${t.slice(0, 89)}…` : t;
}

export function SkillHistory({ skill }: { skill: Skill }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [versions, setVersions] = useState<SkillVersion[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [against, setAgainst] = useState<number | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);

  /* Read again whenever the skill's current version moves: a save here, a restore, another window. */
  useEffect(() => {
    let live = true;
    void actions.ask('skill.versions', { skillId: skill.id }).then((r) => {
      if (live && r) setVersions(r.versions);
    });
    return () => {
      live = false;
    };
  }, [actions, skill.id, skill.currentVersion]);

  const current = skill.currentVersion ?? versions?.[0]?.n ?? null;
  const base = against ?? current;

  useEffect(() => {
    setDiff(null);
    if (picked === null || base === null || picked === base) return;
    let live = true;
    void actions.ask('skill.diff', { skillId: skill.id, a: picked, b: base }).then((r) => {
      if (live && r) setDiff(r.diff);
    });
    return () => {
      live = false;
    };
  }, [actions, skill.id, picked, base]);

  if (!versions) {
    return (
      <section className="skill-history" aria-label="History">
        <h4 className="skill-history__title">History</h4>
        <p className="hint">Loading…</p>
      </section>
    );
  }

  const byN = new Map(versions.map((v) => [v.n, v] as const));
  const restore = (n: number): void => {
    setRestoring(true);
    void actions
      .ask('skill.restore', { skillId: skill.id, n })
      .then((r) => {
        if (!r) return;
        actions.store.handle('skill.updated', { skill: r.skill });
        actions.store.toast('info', `Version ${n} is current again, saved as version ${r.version.n}.`);
        setPicked(null);
        setAgainst(null);
      })
      .finally(() => {
        setRestoring(false);
        setConfirming(false);
      });
  };

  return (
    <section className="skill-history" aria-label="History">
      <h4 className="skill-history__title">History</h4>
      <ol className="skill-history__list">
        {versions.map((v) => {
          const isCurrent = v.n === current;
          return (
            <li key={v.id}>
              <button
                type="button"
                className={`skill-history__row${picked === v.n ? ' skill-history__row--on' : ''}`}
                aria-pressed={picked === v.n}
                onClick={() => {
                  setPicked(picked === v.n ? null : v.n);
                  setAgainst(null);
                  setConfirming(false);
                }}
              >
                <span className="skill-history__n">v{v.n}</span>
                <span className="skill-history__what">{changeLine(byN.get(v.n - 1), v)}</span>
                <span className="skill-history__meta">
                  {versionWho(v, state.bots, state.access?.you.name ?? null)} · {formatRelative(v.createdAt)}
                  {isCurrent ? ' · current' : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {picked !== null ? (
        <div className="skill-history__detail">
          <div className="skill-history__compare">
            <div className="skill-history__against">
              <span className="label">Compare version {picked} with</span>
              <Select
                value={base ?? 0}
                ariaLabel={`Compare version ${picked} with`}
                options={versions
                  .filter((v) => v.n !== picked)
                  .map((v) => ({ value: v.n, label: v.n === current ? `the current one (v${v.n})` : `v${v.n}` }))}
                onChange={(n) => setAgainst(n)}
              />
            </div>
            {picked !== current ? (
              <button type="button" className="btn" disabled={restoring} onClick={() => setConfirming(true)}>
                Restore this version
              </button>
            ) : null}
          </div>
          {confirming ? (
            <Confirm
              tone="plain"
              text={`Put version ${picked}'s words back? They are saved as a new version, so what is there now stays in the history.`}
              confirmLabel="Restore"
              working={restoring}
              onConfirm={() => restore(picked)}
              onCancel={() => setConfirming(false)}
            />
          ) : null}
          {picked === base ? (
            <p className="hint">This is the current version.</p>
          ) : diff === null ? (
            <p className="hint">
              <Spinner /> Comparing…
            </p>
          ) : diff ? (
            <DiffView detail={diff} tone="quiet" label={`Version ${picked} to version ${base}`} />
          ) : (
            <p className="hint">The instructions are the same in both; only the title or description differs.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
