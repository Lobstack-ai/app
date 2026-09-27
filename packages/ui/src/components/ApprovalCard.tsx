import { useState } from 'react';
import type { Approval, ApprovalKind, CallNovelty } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative, parseJsonObject } from '../lib/format.js';
import { ArrowOut, Check, Spinner } from './Icon.js';
import './approval.css';

function DiffView({ detail }: { detail: string }): JSX.Element {
  // A unified diff ends with a newline, which would otherwise render as a
  // blank row of context tacked onto the end of the hunk.
  const lines = detail.replace(/\n+$/, '').split('\n');
  return (
    <div className="diff" role="group" aria-label="Proposed change">
      {lines.map((line, i) => {
        const isFile = line.startsWith('+++') || line.startsWith('---');
        const isHunk = line.startsWith('@@');
        const isAdd = !isFile && line.startsWith('+');
        const isDel = !isFile && line.startsWith('-');
        const cls = isFile
          ? 'diff__file'
          : isHunk
            ? 'diff__hunk'
            : isAdd
              ? 'diff__add'
              : isDel
                ? 'diff__del'
                : 'diff__ctx';
        // The marker moves into the gutter so the code itself stays aligned.
        const body = isAdd || isDel ? line.slice(1) : line;
        return (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} className={`diff__line ${cls}`}>
            <span className="diff__gutter" aria-hidden="true">
              {isAdd ? '+' : isDel ? '\u2212' : ''}
            </span>
            <code>{body || ' '}</code>
          </div>
        );
      })}
    </div>
  );
}

function ArgsTable({ rows }: { rows: Record<string, unknown> }): JSX.Element {
  return (
    <table className="args">
      <tbody>
        {Object.entries(rows).map(([key, value]) => (
          <tr key={key}>
            <th scope="row">{key}</th>
            <td>{typeof value === 'string' ? value : JSON.stringify(value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * What the daemon knows about this request, structured.
 *
 * `detailJson` is the same detail the daemon already had in hand, so the table
 * below is read rather than recovered by parsing a string it stringified.
 * Older rows predate the field and carry only `detail`.
 */
interface ApprovalDetail {
  server?: string | null;
  readOnly?: boolean;
  canRememberForSession?: boolean;
  /** See `compareWithPrior` in core/novelty.ts. Absent on older rows. */
  novelty?: CallNovelty;
  [key: string]: unknown;
}

/**
 * What the bot is asking for, said the way a person would say it.
 *
 * The card leads with this rather than with the daemon's discriminator,
 * because `mcp` is a word from our schema and not from anybody's day.
 */
const KIND_ASK: Record<ApprovalKind, string> = {
  read: 'Wants to read something',
  write: 'Wants to change a file',
  shell: 'Wants to run a command',
  mcp: 'Wants to use a tool',
  url: 'Wants to fetch a URL',
  /* Not "wants to write a file" -- it has already made the file, where it
     works, and nobody has seen it. What it is asking for is to put it in
     front of you. */
  artifact: 'Wants to put a file in this conversation',
  custom_tool: 'Wants to use a tool',
  other: 'Wants your go-ahead',
};

/** Facts the card already prints above the detail; not worth a table row. */
const HEADER_KEYS = new Set(['kind', 'server', 'target', 'intention', 'novelty']);

/**
 * What is different about this call, compared with what this bot was approved
 * for before. The call itself is shown in full below; this is the line that
 * says which part of it to read hardest.
 */
export function WhatIsNew({ novelty }: { novelty: CallNovelty | undefined }): JSX.Element | null {
  if (!novelty) return null;
  if (novelty.priorCount === 0) {
    return (
      <p className="apr__new apr__new--first">
        The first request like this from this bot, so there is nothing earlier to compare it with.
      </p>
    );
  }
  if (!novelty.newTarget && novelty.newDomains.length === 0) {
    return (
      <p className="apr__new apr__new--same">
        Same target as a call you approved before.
      </p>
    );
  }
  return (
    <div className="apr__new apr__new--changed" role="note">
      <span className="apr__new-title">Not like the calls you approved before</span>
      <ul>
        {novelty.newTarget ? (
          <li>
            A new target
            {novelty.recentTargets.length > 0 ? (
              <>
                {' '}
                — earlier ones were <code>{novelty.recentTargets.join(', ')}</code>
              </>
            ) : null}
            .
          </li>
        ) : null}
        {novelty.newDomains.map((d) => (
          <li key={d}>
            A destination not seen before: <code>{d}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

function structuredDetail(approval: Approval): ApprovalDetail | null {
  return parseJsonObject(approval.detailJson) as ApprovalDetail | null;
}

function Detail({ approval }: { approval: Approval }): JSX.Element | null {
  if (approval.kind === 'write') {
    return approval.detail ? <DiffView detail={approval.detail} /> : null;
  }
  if (approval.kind === 'shell') {
    if (!approval.detail) return null;
    return (
      <pre className="cmd">
        <span className="cmd__prompt" aria-hidden="true">
          $
        </span>
        {approval.detail.replace(/^\$\s*/, '')}
      </pre>
    );
  }
  if (approval.kind === 'mcp' || approval.kind === 'custom_tool') {
    const structured = structuredDetail(approval);
    // Structured first. Rows the card already states in its header would only
    // be said twice, so they are dropped rather than tabulated.
    const rows = structured
      ? Object.fromEntries(
          Object.entries(structured).filter(([key]) => !HEADER_KEYS.has(key)),
        )
      : // Older rows predate `detailJson` and carry only the stringified detail.
        parseJsonObject(approval.detail);

    const table = rows && Object.keys(rows).length > 0 ? <ArgsTable rows={rows} /> : null;
    // The daemon's structured detail describes the call, not its payload, and
    // for an MCP tool the payload is the part a person is actually deciding
    // about. Show it as it arrived rather than dropping it.
    const payload = structured && approval.detail ? approval.detail : null;
    if (!table && !payload) return null;
    return (
      <>
        {table}
        {payload ? (
          <div className="apr__payload">
            <span className="label">Arguments</span>
            <pre className="code">{payload}</pre>
          </div>
        ) : null}
      </>
    );
  }
  return approval.detail ? <pre className="code">{approval.detail}</pre> : null;
}

/**
 * One request, and the two or three ways to answer it.
 *
 * The deny flow can be driven from outside: the approval inbox arms it from
 * the keyboard, so `denyOpen` and `onDenyOpenChange` make that state
 * controlled when they are passed and leave it internal when they are not.
 * `selected` is the inbox's cursor.
 */
export function ApprovalCard({
  approval,
  showContext = false,
  selected = false,
  denyOpen,
  onDenyOpenChange,
  busy = false,
}: {
  approval: Approval;
  showContext?: boolean;
  selected?: boolean;
  denyOpen?: boolean;
  onDenyOpenChange?: (open: boolean) => void;
  /** A decision started from outside the card -- the inbox's keyboard. */
  busy?: boolean;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [denyingSelf, setDenyingSelf] = useState(false);
  const denying = denyOpen ?? denyingSelf;
  const setDenying = (open: boolean): void => {
    setDenyingSelf(open);
    onDenyOpenChange?.(open);
  };
  const [feedback, setFeedback] = useState('');
  // The daemon rejects a second decision on the same approval, so the buttons
  // go dead the moment one is in flight rather than earning a `conflict` toast.
  const [decidingSelf, setDecidingSelf] = useState(false);
  const deciding = decidingSelf || busy;
  const bot = botById(state, approval.botId);
  const structured = structuredDetail(approval);
  const canRemember = structured?.canRememberForSession !== false;

  const decide = (
    decision: 'approve_once' | 'approve_for_session' | 'deny',
    why?: string,
  ): void => {
    if (deciding) return;
    setDecidingSelf(true);
    void actions.decide(approval.id, decision, why).finally(() => setDecidingSelf(false));
  };

  if (approval.state !== 'pending') {
    const verb =
      approval.state === 'granted' ? 'Approved' : approval.state === 'denied' ? 'Denied' : 'Expired';
    return (
      <p className={`apr--resolved apr--${approval.state}`}>
        <span className="apr__verb">{verb}</span>
        <span className="apr__resolved-text">{approval.intention}</span>
        {approval.rememberRule ? (
          <span className="apr__remembered" title={approval.rememberRule}>
            remembered
          </span>
        ) : null}
        <span className="apr__when">{formatRelative(approval.decidedAt ?? approval.createdAt)}</span>
      </p>
    );
  }

  return (
    <section
      className={`apr${selected ? ' is-selected' : ''}`}
      id={`approval-${approval.id}`}
      aria-label="Approval request"
      aria-current={selected ? 'true' : undefined}
    >
      <header className="apr__head">
        {/* The dot never carries the meaning on its own: it sits beside the
            sentence that does. */}
        <span className="apr__dot" aria-hidden="true" />
        <h3 className="apr__intent">{approval.intention}</h3>
      </header>

      <p className="apr__target">{approval.target}</p>

      <WhatIsNew novelty={structured?.novelty} />

      <p className="apr__meta">
        <span>{KIND_ASK[approval.kind]}</span>
        {structured?.server ? <span>{structured.server}</span> : null}
        <span>{formatRelative(approval.createdAt)}</span>
        {structured?.readOnly ? <span className="chip chip--ok">read-only</span> : null}
        {showContext && bot ? (
          <button
            type="button"
            className="apr__context"
            onClick={() => void actions.openThread(approval.threadId)}
          >
            Open the thread
            <ArrowOut size={11} />
          </button>
        ) : null}
      </p>

      <Detail approval={approval} />

      {denying ? (
        <div className="apr__deny">
          <label className="sr-only" htmlFor={`fb-${approval.id}`}>
            Why not?
          </label>
          <input
            id={`fb-${approval.id}`}
            className="field"
            placeholder="Why not? The bot gets this and adapts."
            value={feedback}
            autoFocus
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') decide('deny', feedback);
              if (e.key === 'Escape') setDenying(false);
            }}
          />
          <button
            type="button"
            className="btn btn--danger"
            disabled={deciding}
            onClick={() => decide('deny', feedback)}
          >
            Deny
          </button>
          <button type="button" className="btn btn--quiet" onClick={() => setDenying(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="apr__actions">
          <button
            type="button"
            className="btn btn--primary btn--tall"
            disabled={deciding}
            onClick={() => decide('approve_once')}
          >
            {deciding ? <Spinner /> : <Check />}
            {deciding ? 'Deciding…' : 'Approve'}
          </button>
          {canRemember ? (
            <button
              type="button"
              className="btn btn--tall"
              disabled={deciding}
              onClick={() => decide('approve_for_session')}
              title="Auto-approve calls of this shape for the rest of this session"
            >
              Always allow
            </button>
          ) : null}
          {/* Deny is set apart from the two ways of saying yes, so it is never
              the button you hit by momentum. */}
          <span className="apr__actions-gap" />
          <button
            type="button"
            className="btn btn--danger btn--tall"
            disabled={deciding}
            onClick={() => setDenying(true)}
          >
            Deny
          </button>
        </div>
      )}
    </section>
  );
}
