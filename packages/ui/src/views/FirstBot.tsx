import { useState } from 'react';
import type { ApprovalPolicy } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import './views.css';

interface Suggestion {
  key: string;
  name: string;
  avatar: string;
  role: string;
  systemPrompt: string;
  approvalPolicy: ApprovalPolicy;
  blurb: string;
}

/**
 * Three starting points, deliberately generic.
 *
 * They exist so the first screen is a decision rather than an empty form. Every
 * field is editable before the bot is created; nothing here is a template the
 * user is stuck with.
 */
const SUGGESTIONS: Suggestion[] = [
  {
    key: 'triage',
    name: 'Inbox triage',
    avatar: 'IT',
    role: 'Reads a shared inbox and files what matters',
    blurb: 'Reads, classifies, files, answers the easy ones and escalates the rest.',
    approvalPolicy: 'ask_on_write',
    systemPrompt: [
      'You read a shared inbox on my behalf.',
      '',
      'Classify each thread, file what needs filing, and answer only what you can',
      'answer from what you have been given. Escalate anything sensitive to me',
      'instead of replying. Report in counts first, detail second.',
    ].join('\n'),
  },
  {
    key: 'repo',
    name: 'Repo watcher',
    avatar: 'RW',
    role: 'Watches a repository and flags anything risky',
    blurb: 'Reads pull requests and CI, explains what changed and what it would break.',
    approvalPolicy: 'ask_on_write',
    systemPrompt: [
      'You watch a code repository.',
      '',
      'Read the code before you form a view, and quote the lines you relied on.',
      'When you propose a change, propose the smallest one that works. Branch and',
      'open a pull request; never push to the default branch.',
    ].join('\n'),
  },
  {
    key: 'research',
    name: 'Research',
    avatar: 'RE',
    role: 'Answers open questions with sources',
    blurb: 'Goes and finds out, then reports what it found and how confident it is.',
    approvalPolicy: 'ask_on_write',
    systemPrompt: [
      'You answer open questions.',
      '',
      'Look things up rather than recalling them. Give the answer first, then the',
      'evidence, then what you could not establish. Say plainly when the sources',
      'disagree, and never present a guess as a finding.',
    ].join('\n'),
  },
];

export function FirstBot(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [draft, setDraft] = useState<Suggestion | null>(null);
  const [busy, setBusy] = useState(false);
  const first = state.bots.length === 0;

  const create = async (): Promise<void> => {
    if (!draft || busy) return;
    setBusy(true);
    await actions.createBot({
      name: draft.name,
      avatar: draft.avatar.slice(0, 2).toUpperCase(),
      role: draft.role,
      systemPrompt: draft.systemPrompt,
      approvalPolicy: draft.approvalPolicy,
    });
    setBusy(false);
    setDraft(null);
  };

  return (
    <div className="page page--calm">
      <header className="page__head first__head">
        <h1 className="page__title first__title">
          {first ? 'Start with one bot' : 'New bot'}
        </h1>
        <p className="first__lead">
          A bot is a name, a job, and how much rope you give it. Pick a starting point — you can
          edit anything before you create it.
        </p>
      </header>

      <div className="page__body page__body--narrow first__body">
        <div className="suggests">
          {SUGGESTIONS.map((s) => (
            <button
              key={s.key}
              type="button"
              className={`suggest${draft?.key === s.key ? ' is-on' : ''}`}
              onClick={() => setDraft(s)}
            >
              <span className="suggest__avatar">{s.avatar}</span>
              <span className="suggest__name">{s.name}</span>
              <span className="suggest__blurb">{s.blurb}</span>
            </button>
          ))}
        </div>

        {draft ? (
          <section className="block">
            <h2 className="sect-title block__title">Before you create it</h2>
            <div className="grid-2">
              <label className="stack">
                <span className="label">Name</span>
                <input
                  className="field"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <label className="stack">
                <span className="label">Monogram</span>
                <input
                  className="field"
                  maxLength={2}
                  value={draft.avatar}
                  onChange={(e) => setDraft({ ...draft, avatar: e.target.value })}
                />
              </label>
            </div>
            <label className="stack">
              <span className="label">Role</span>
              <input
                className="field"
                value={draft.role}
                onChange={(e) => setDraft({ ...draft, role: e.target.value })}
              />
            </label>
            <label className="stack">
              <span className="label">Instructions</span>
              <textarea
                className="field"
                rows={8}
                value={draft.systemPrompt}
                onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
              />
            </label>
            <p className="hint">
              It will ask before it changes anything. You can loosen or tighten that in its profile
              once it exists.
            </p>
            <div className="row-gap">
              <button
                type="button"
                className="btn btn--primary btn--tall"
                disabled={busy || !draft.name.trim()}
                onClick={() => void create()}
              >
                {busy ? 'Creating…' : `Create ${draft.name}`}
              </button>
              <button type="button" className="btn btn--tall" onClick={() => setDraft(null)}>
                Cancel
              </button>
            </div>
          </section>
        ) : (
          <p className="first__note">
            Nothing is created until you press the button, and everything about a bot can be
            changed afterwards — including what it remembers.
          </p>
        )}
      </div>
    </div>
  );
}
