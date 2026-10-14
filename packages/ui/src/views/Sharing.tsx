import { useMemo, useRef, useState } from 'react';
import type { PackEntry, PackImportSummary, PackItemKind, PackSuggestion } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Alert, Check, Spinner } from '../components/Icon.js';
import { formatDay } from '../lib/format.js';
import { SharedSection } from './SharedSection.js';
import './sharing.css';

/**
 * Settings › Sharing: bots to and from a file.
 *
 * The file is the escape hatch in the shared-workspaces spec: it moves the
 * same things lobstack.ai will keep in step (bots, skills, routines, the
 * knowledge page) between two computers with no account at all, and it is
 * held to the same rule -- nothing in a file can make a bot here ask you less.
 * So the import is a preview first: what will be added, what needs connecting,
 * and every change that would loosen something, put to the person as a choice
 * that starts on "keep".
 */
export function SharingTab(): JSX.Element {
  return (
    <>
      <SharedSection />
      <ExportSection />
      <ImportSection />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

function ExportSection(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  // Ticked by default: the usual reason to export is "all of it".
  const [left, setLeft] = useState<Set<string>>(new Set());
  const [knowledge, setKnowledge] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const chosen = bots.filter((b) => !left.has(b.id));
  const all = chosen.length === bots.length;

  async function run(): Promise<void> {
    setBusy(true);
    setDone(null);
    const result = await actions.exportPack(all ? { knowledge } : { botIds: chosen.map((b) => b.id), knowledge });
    setBusy(false);
    if (result) setDone(`Saved ${result.filename}.`);
  }

  return (
    <section className="sect">
      <h3 className="sect__title">Export agents to a file</h3>
      <p className="hint pack__lede">
        The file holds each agent’s instructions, skills, routines and approval setting, so a teammate or
        another computer can have the same agents. It never holds your sign-ins, your conversations, or the
        notes an agent keeps about you.
      </p>

      {bots.length === 0 ? (
        <p className="hint">There are no agents in this workspace yet.</p>
      ) : (
        <ul className="pack__picks" aria-label="Agents to export">
          {bots.map((b) => (
            <li key={b.id}>
              <label className="pack__pick">
                <input
                  type="checkbox"
                  checked={!left.has(b.id)}
                  onChange={(e) => {
                    const next = new Set(left);
                    if (e.target.checked) next.delete(b.id);
                    else next.add(b.id);
                    setLeft(next);
                    setDone(null);
                  }}
                />
                <span className="pack__pick-name">{b.name}</span>
                {b.role ? <span className="pack__pick-role">{b.role}</span> : null}
              </label>
            </li>
          ))}
        </ul>
      )}

      <label className="pack__pick pack__pick--option">
        <input type="checkbox" checked={knowledge} onChange={(e) => setKnowledge(e.target.checked)} />
        <span className="pack__pick-name">Include the knowledge page</span>
      </label>

      <div className="pack__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || chosen.length === 0}
          onClick={() => void run()}
        >
          {busy ? <Spinner size={14} /> : null}
          Export agents to a file…
        </button>
        {done ? (
          <span className="saved" role="status">
            <Check size={12} />
            {done}
          </span>
        ) : null}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

type ImportState =
  | { step: 'idle' }
  | { step: 'reading' }
  | { step: 'problem'; message: string }
  | { step: 'preview'; filename: string; text: string; summary: PackImportSummary }
  | { step: 'importing'; filename: string; text: string; summary: PackImportSummary }
  | { step: 'done'; summary: PackImportSummary };

function ImportSection(): JSX.Element {
  const actions = useActions();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<ImportState>({ step: 'idle' });
  /** Suggestion ids the person switched to "apply". Everything starts on keep. */
  const [yes, setYes] = useState<Set<string>>(new Set());

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    setState({ step: 'reading' });
    setYes(new Set());
    const text = await file.text();
    const preview = await actions.previewPack(text);
    if (input.current) input.current.value = '';
    setState(
      preview.ok
        ? { step: 'preview', filename: file.name, text, summary: preview.summary }
        : { step: 'problem', message: preview.problem },
    );
  }

  async function confirm(): Promise<void> {
    if (state.step !== 'preview') return;
    setState({ ...state, step: 'importing' });
    const summary = await actions.importPack(state.text, [...yes]);
    setState(summary ? { step: 'done', summary } : { ...state, step: 'preview' });
  }

  return (
    <section className="sect">
      <h3 className="sect__title">Import from a file</h3>
      <p className="hint pack__lede">
        Adds the agents in a file to this workspace. You see what changes first. Anything that would make an agent
        ask you less, or switch a routine on, stays as it is unless you choose otherwise.
      </p>

      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => void pick(e.target.files?.[0])}
      />

      {state.step === 'preview' || state.step === 'importing' ? (
        <PackPreview
          filename={state.filename}
          summary={state.summary}
          yes={yes}
          onChoose={(id, apply) => {
            const next = new Set(yes);
            if (apply) next.add(id);
            else next.delete(id);
            setYes(next);
          }}
          busy={state.step === 'importing'}
          onImport={() => void confirm()}
          onCancel={() => setState({ step: 'idle' })}
        />
      ) : state.step === 'done' ? (
        <PackDone summary={state.summary} onClose={() => setState({ step: 'idle' })} />
      ) : (
        <div className="pack__actions">
          <button
            type="button"
            className="btn"
            disabled={state.step === 'reading'}
            onClick={() => input.current?.click()}
          >
            {state.step === 'reading' ? <Spinner size={14} /> : null}
            Import from a file…
          </button>
          {state.step === 'problem' ? (
            <span className="pack__problem" role="alert">
              {state.message}
            </span>
          ) : null}
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* The preview                                                         */
/* ------------------------------------------------------------------ */

const KIND_WORD: Record<PackItemKind, [string, string]> = {
  bot: ['agent', 'agents'],
  skill: ['skill', 'skills'],
  template: ['template', 'templates'],
  knowledge: ['knowledge page', 'knowledge pages'],
  routine: ['routine', 'routines'],
  trigger: ['trigger', 'triggers'],
  connector: ['connector', 'connectors'],
};

const KIND_TAG: Record<PackItemKind, string> = {
  bot: 'Agent',
  skill: 'Skill',
  template: 'Template',
  knowledge: 'Knowledge',
  routine: 'Routine',
  trigger: 'Trigger',
  connector: 'Connector',
};

/** "2 bots and 3 skills". */
export function countWords(entries: readonly PackEntry[]): string {
  const counts = new Map<PackItemKind, number>();
  for (const e of entries) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const parts = [...counts.entries()].map(([k, n]) => `${n} ${KIND_WORD[k][n === 1 ? 0 : 1]}`);
  if (parts.length <= 1) return parts[0] ?? 'nothing';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The lines Readiness will show once this is in: what a person here still has to do. */
export function afterLines(summary: PackImportSummary): string[] {
  const lines = summary.needs.map((n) => n.line);
  for (const name of summary.repoBots) lines.push(`${name} works on a repository: pick yours`);
  if (summary.switchedOff.length > 0) {
    const n = summary.switchedOff.length;
    lines.push(
      n === 1
        ? `${summary.switchedOff[0]} arrives switched off. Turn it on when you want it to run here.`
        : `${n} routines and triggers arrive switched off. Turn them on when you want them to run here.`,
    );
  }
  for (const slug of summary.missingSkills) lines.push(`No skill called ${slug} is here or in the library`);
  return lines;
}

export function PackPreview({
  filename,
  summary,
  yes,
  onChoose,
  busy,
  onImport,
  onCancel,
}: {
  filename: string;
  summary: PackImportSummary;
  yes: ReadonlySet<string>;
  onChoose: (id: string, apply: boolean) => void;
  busy: boolean;
  onImport: () => void;
  onCancel: () => void;
}): JSX.Element {
  const groups = useMemo(() => {
    const by = (a: PackEntry['action']): PackEntry[] => summary.entries.filter((e) => e.action === a);
    return { add: by('add'), update: by('update'), unchanged: by('unchanged'), skipped: by('skipped') };
  }, [summary]);
  const after = afterLines(summary);
  const from = [
    `From “${summary.source.name || 'a workspace'}”`,
    summary.source.exportedBy ? `exported by ${summary.source.exportedBy}` : null,
    formatDay(summary.source.exportedAt) || null,
  ]
    .filter(Boolean)
    .join(' · ');
  const nothing = groups.add.length === 0 && groups.update.length === 0 && summary.suggestions.length === 0;

  return (
    <div className="pack" aria-label="Import preview">
      <header className="pack__head">
        <p className="pack__from">{from}</p>
        <p className="pack__file">{filename}</p>
      </header>

      <EntryGroup title="Will be added" entries={groups.add} />
      <EntryGroup title="Will change" entries={groups.update} />
      {groups.unchanged.length > 0 ? (
        <p className="hint pack__quiet">Already here and unchanged: {countWords(groups.unchanged)}.</p>
      ) : null}
      <EntryGroup title="Can’t be used here" entries={groups.skipped} />

      {summary.suggestions.length > 0 ? (
        <div className="pack__group">
          <h4 className="pack__group-title">Your call</h4>
          <p className="hint pack__quiet">
            Each of these stays as it is here unless you choose otherwise.
          </p>
          <ul className="pack__choices">
            {summary.suggestions.map((s) => (
              <Choice key={s.id} s={s} apply={yes.has(s.id)} onChoose={onChoose} />
            ))}
          </ul>
        </div>
      ) : null}

      {after.length > 0 ? (
        <div className="pack__group">
          <h4 className="pack__group-title">After importing</h4>
          <ul className="pack__needs">
            {after.map((line) => (
              <li key={line} className="pack__need">
                <Alert size={14} />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <footer className="pack__foot">
        <button type="button" className="btn btn--quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" onClick={onImport} disabled={busy || nothing}>
          {busy ? <Spinner size={14} /> : null}
          {nothing ? 'Nothing new to add' : 'Add to this workspace'}
        </button>
      </footer>
    </div>
  );
}

function EntryGroup({ title, entries }: { title: string; entries: readonly PackEntry[] }): JSX.Element | null {
  if (entries.length === 0) return null;
  return (
    <div className="pack__group">
      <h4 className="pack__group-title">
        {title}
        <span className="pack__count">{entries.length}</span>
      </h4>
      <ul className="pack__entries">
        {entries.map((e) => (
          <li key={e.itemId} className="pack__entry">
            <span className="pack__tag">{KIND_TAG[e.kind]}</span>
            <span className="pack__name">{e.name}</span>
            {e.detail ? <span className="pack__detail">{e.detail}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Choice({
  s,
  apply,
  onChoose,
}: {
  s: PackSuggestion;
  apply: boolean;
  onChoose: (id: string, apply: boolean) => void;
}): JSX.Element {
  return (
    <li className="pack__choice">
      <span className="pack__choice-text">{s.message}</span>
      <span className="segmented pack__seg" role="radiogroup" aria-label={s.message}>
        <button
          type="button"
          role="radio"
          aria-checked={!apply}
          className={`segmented__btn${!apply ? ' is-on' : ''}`}
          onClick={() => onChoose(s.id, false)}
        >
          {s.keepLabel}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={apply}
          className={`segmented__btn${apply ? ' is-on' : ''}`}
          onClick={() => onChoose(s.id, true)}
        >
          {s.applyLabel}
        </button>
      </span>
    </li>
  );
}

function PackDone({ summary, onClose }: { summary: PackImportSummary; onClose: () => void }): JSX.Element {
  const added = summary.entries.filter((e) => e.action === 'add');
  const changed = summary.entries.filter((e) => e.action === 'update');
  const after = afterLines(summary);
  const said = [
    added.length > 0 ? `Added ${countWords(added)}.` : null,
    changed.length > 0 ? `Changed ${countWords(changed)}.` : null,
  ].filter(Boolean);
  return (
    <div className="pack" role="status">
      <p className="pack__done">
        <Check size={14} />
        {said.length > 0 ? said.join(' ') : 'Nothing needed to change.'}
      </p>
      {after.length > 0 ? (
        <ul className="pack__needs">
          {after.map((line) => (
            <li key={line} className="pack__need">
              <Alert size={14} />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <footer className="pack__foot">
        <button type="button" className="btn" onClick={onClose}>
          Done
        </button>
      </footer>
    </div>
  );
}
