import { useState } from 'react';
import type { Approval, ApprovalKind } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative, parseJsonObject } from '../lib/format.js';
import { Check } from './Icon.js';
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
  custom_tool: 'Wants to use a tool',
  other: 'Wants your go-ahead',
};

/** Facts the card already prints above the detail; not worth a table row. */
const HEADER_KEYS = new Set(['kind', 'server', 'target', 'intention']);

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

export function ApprovalCard({
  approval,
  showContext = false,
}: {
  approval: Approval;
  showContext?: boolean;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [denying, setDenying] = useState(false);
  const [feedback, setFeedback] = useState('');
  // The daemon rejects a second decision on the same approval, so the buttons
  // go dead the moment one is in flight rather than earning a `conflict` toast.
  const [deciding, setDeciding] = useState(false);
  const bot = botById(state, approval.botId);
  const structured = structuredDetail(approval);
  const canRemember = structured?.canRememberForSession !== false;

  const decide = (
    decision: 'approve_once' | 'approve_for_session' | 'deny',
    why?: string,
  ): void => {
    if (deciding) return;
    setDeciding(true);
    void actions.decide(approval.id, decision, why).finally(() => setDeciding(false));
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
    <section className="apr" aria-label="Approval request">
      <header className="apr__head">
        {/* The dot never carries the meaning on its own: it sits beside the
            sentence that does. */}
        <span className="apr__dot" aria-hidden="true" />
        <h3 className="apr__intent">{approval.intention}</h3>
      </header>

      <p className="apr__target">{approval.target}</p>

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
            {bot.name} — open thread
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
            <Check />
            Approve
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
