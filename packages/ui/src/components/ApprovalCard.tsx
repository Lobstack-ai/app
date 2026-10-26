import { useEffect, useState } from 'react';
import { approveRefusal, type Approval, type ApprovalKind, type CallNovelty } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative, parseJsonObject } from '../lib/format.js';
import { ArrowOut, Check, Spinner } from './Icon.js';
import { Orb, orbSeed } from './Orb.js';
import { DiffView } from './DiffView.js';
import './approval.css';
import './autonomy.css';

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
  /** "8 of 10 toward asking less" (bots that learn, step 4), as it stood when asked. Absent: say nothing. */
  towardAskingLess?: { have: number; need: number } | null;
  [key: string]: unknown;
}

/** Approved by a permission the bot earned and a person kept (`grant:<id>`). */
const earnedGrant = (a: Approval): boolean => a.decidedBy === 'policy' && (a.decidedByName ?? '').startsWith('grant:');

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
  trigger: 'Wants to set up something that runs later, without you',
  memory: 'Wants to change what it remembers',
  computer: 'Wants to use your computer',
  payment: 'Wants to pay, from its own wallet',
  setup: 'Wants to change how your workspace is set up',
  /* The password is typed by the app, on that site only; the agent never sees it (logins.ts). */
  login: 'Wants to sign in with a saved login',
  custom_tool: 'Wants to use a tool',
  other: 'Wants your go-ahead',
};

/**
 * Facts the card already prints above the detail, or already acts on, so not
 * worth a table row. `readOnly` and `canRememberForSession` are the daemon's
 * flags (the second decides whether "for this session" is offered); as rows
 * they only read "readOnly false" to someone deciding about an email.
 */
const HEADER_KEYS = new Set([
  'kind',
  'server',
  'target',
  'intention',
  'novelty',
  'towardAskingLess',
  'readOnly',
  'canRememberForSession',
  // The daemon's flag; the card says it in words (risk), not as a row reading "publishes false".
  'publishes',
]);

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
        The first request like this from this agent, so there is nothing earlier to compare it with.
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

/** The line the daemon puts before the prompt (older daemons say "bot"). */
const PROMPT_MARK = /\nWhat the (?:bot|agent) will be told:\n/;

/**
 * A trigger, in plain words: what fires it, the filter, the bot, where it
 * posts, its limits -- then the prompt it will be given. Laid out as a list
 * of facts because each line is a separate thing to agree to.
 */
function TriggerDetail({ detail }: { detail: string }): JSX.Element {
  const mark = PROMPT_MARK.exec(detail);
  const head = mark ? detail.slice(0, mark.index) : detail;
  const lines = (head ?? '').split('\n').filter((l) => l.trim());
  const facts = lines.filter((l) => /^[A-Z][A-Za-z ]{1,20}: /.test(l)).map((l) => {
    const i = l.indexOf(': ');
    return [l.slice(0, i), l.slice(i + 2)] as const;
  });
  const notes = lines.filter((l) => !/^[A-Z][A-Za-z ]{1,20}: /.test(l));
  const prompt = mark ? detail.slice(mark.index + mark[0].length).trim() : '';
  return (
    <div className="apr__trigger">
      <dl className="apr__facts">
        {facts.map(([k, v]) => (
          <div key={k} className="apr__fact">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {notes.map((n) => (
        <p key={n} className="apr__trigger-note">
          {n}
        </p>
      ))}
      {prompt ? (
        <div className="apr__payload">
          <span className="label">What the agent will be told</span>
          <pre className="code">{prompt}</pre>
        </div>
      ) : null}
    </div>
  );
}

function Detail({ approval }: { approval: Approval }): JSX.Element | null {
  if (approval.kind === 'trigger') {
    return approval.detail ? <TriggerDetail detail={approval.detail} /> : null;
  }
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
  /* A bot asking for access (setupTools.ts) writes the card in sentences: show them as sentences. */
  if (accessLabel(approval) && approval.detail) {
    return (
      <div className="apr__prose">
        {approval.detail.split(/\n{2,}/).map((p, i) => (
          <p key={i} style={{ margin: '0 0 8px', whiteSpace: 'pre-line' }}>
            {p}
          </p>
        ))}
      </div>
    );
  }
  return approval.detail ? <pre className="code">{approval.detail}</pre> : null;
}

/** The button for a bot's request for access says what it does. Null for every other card. */
function accessLabel(approval: Approval): string | null {
  /* Our action, so capitalised: the app logs in, the agent does not see how. */
  if (approval.kind === 'login') return 'Log In';
  if (approval.kind !== 'setup') return null;
  if (approval.target.startsWith('request_repo_binding:')) return 'Add repository';
  if (approval.target.startsWith('request_connector_writes:')) return 'Allow changes';
  if (approval.target === 'request_computer_control') return 'Yes, for this run';
  return null;
}

/** How long a fresh yes shows the approved orb. Brief: it is a moment. */
export const APPROVED_MS = 6000;

/**
 * True while `at` is less than `ms` old, and false once it is not -- one
 * timer, set for the moment it stops being true. A decision loaded from
 * history is already old and never shows it.
 */
export function useJustNow(at: string | null | undefined, ms: number): boolean {
  const left = at ? Date.parse(at) + ms - Date.now() : 0;
  const [, expire] = useState(0);
  useEffect(() => {
    if (!(left > 0)) return undefined;
    const t = globalThis.setTimeout(() => expire((n) => n + 1), left + 20);
    return () => globalThis.clearTimeout(t);
  }, [at, left > 0]);
  return left > 0;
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
  const justApproved = useJustNow(approval.state === 'granted' ? approval.decidedAt : null, APPROVED_MS);
  const bot = botById(state, approval.botId);
  const structured = structuredDetail(approval);
  const towardLess = structured?.towardAskingLess && typeof structured.towardAskingLess.have === 'number' ? structured.towardAskingLess : null;
  /* A saved login's standing yes is "Always for this agent", kept on the login, whatever the engine offers. */
  const signIn = approval.kind === 'login';
  const canRemember = signIn || structured?.canRememberForSession !== false;
  /*
   * On a server several people use, only the person who started the run can
   * approve it (the daemon refuses anyone else; this only says so first).
   * `shared` is false on a single-user install, so none of this shows there.
   */
  const shared = state.access?.shared === true;
  const refusal = shared && state.access ? approveRefusal(approval.startedBy ?? null, state.access.you) : null;
  /* Sealed for a paired phone and waiting there too (Settings › Phone approvals). */
  const alsoOn = state.phone?.out[approval.id] ?? [];

  const decide = (
    decision: 'approve_once' | 'approve_for_session' | 'deny',
    why?: string,
    choice?: 'turn_on',
  ): void => {
    if (deciding) return;
    setDecidingSelf(true);
    void actions
      .decide(approval.id, decision, why, choice)
      .then((ok) => {
        // In the inbox the card leaves the list the moment it is answered, so
        // the yes is acknowledged where it can still be seen -- the same toast
        // the keyboard's `a` gives. In a thread the card stays, as a line
        // that says Approved, so nothing more is needed there.
        if (ok && showContext && decision !== 'deny') {
          actions.store.toast('info', `Approved: ${approval.intention}`, undefined, 'approved');
        }
      })
      .finally(() => setDecidingSelf(false));
  };
  /* Setting up a new trigger: "yes" comes in two strengths, and off is the default one. */
  const creatingTrigger = approval.kind === 'trigger' && approval.target.startsWith('trigger:new:');

  if (approval.state !== 'pending') {
    const verb =
      approval.state === 'granted' ? 'Approved' : approval.state === 'denied' ? 'Denied' : 'Expired';
    return (
      <p className={`apr--resolved apr--${approval.state}`}>
        {/* The moment of a yes: the orb warms to gold for a few seconds, then
            the line is just the stamp, like every older one above it. */}
        {justApproved ? <Orb size={16} state="approved" seed={orbSeed(approval.id)} className="apr__orb" /> : null}
        <span className="apr__verb">
          {verb}
          {earnedGrant(approval) ? ' by an earned permission' : shared && approval.decidedByName ? ` by ${approval.decidedByName}` : ''}
          {approval.decidedVia && approval.decidedViaLabel ? ` from ${approval.decidedViaLabel}` : ''}
        </span>
        <span className="apr__resolved-text">{approval.intention}</span>
        {approval.rememberRule ? (
          <span className="apr__remembered" title={approval.rememberRule}>
            {approval.kind === 'login' ? 'always for this agent' : 'for this conversation'}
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
        {/* Waiting for you: the orb breathes. It never carries the meaning
            on its own -- it sits beside the sentence that does. */}
        <Orb size={16} state="waiting" seed={orbSeed(approval.id)} className="apr__orb" />
        <h3 className="apr__intent">{approval.intention}</h3>
      </header>

      {/* A login's target is its id (`login:lgn_…`); the heading already names the site and the user. */}
      {approval.kind === 'trigger' || approval.kind === 'login' ? null : <p className="apr__target">{approval.target}</p>}

      <WhatIsNew novelty={structured?.novelty} />

      <p className="apr__meta">
        <span>{KIND_ASK[approval.kind]}</span>
        {shared && approval.startedBy ? <span>Started by {approval.startedBy}</span> : null}
        {structured?.server && approval.kind !== 'trigger' ? <span>{structured.server}</span> : null}
        <span>{formatRelative(approval.createdAt)}</span>
        {structured?.readOnly ? <span className="chip chip--ok">read-only</span> : null}
        {towardLess ? (
          <span className="chip apr__toward" title="Each clean yes to exactly this counts. At 10, over a few days, the agent offers to stop asking for it beyond this conversation. You keep or reject the offer.">
            {towardLess.have} of {towardLess.need} toward asking less
          </span>
        ) : null}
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

      {alsoOn.length > 0 ? <p className="apr__phone">Also on {alsoOn.join(' and ')}</p> : null}

      {denying ? (
        <div className="apr__deny">
          <label className="sr-only" htmlFor={`fb-${approval.id}`}>
            Why not?
          </label>
          <input
            id={`fb-${approval.id}`}
            className="field"
            placeholder="Why not? The agent gets this and adapts."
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
            className="btn btn--deny"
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
        <>
        {refusal ? <p className="apr__notice">{refusal}</p> : null}
        <div className="apr__actions">
          {creatingTrigger ? (
            <>
              {/* Off is the default strength of yes, so it is the primary button. */}
              <button
                type="button"
                className="btn btn--yes btn--tall"
                disabled={deciding || refusal !== null}
                onClick={() => decide('approve_once')}
                title="Save it switched off. Turn it on from the Triggers page when you are ready."
              >
                {deciding ? <Spinner /> : <Check />}
                {deciding ? 'Deciding…' : 'Approve, leave it off'}
              </button>
              <button
                type="button"
                className="btn btn--yes-quiet btn--tall"
                disabled={deciding || refusal !== null}
                onClick={() => decide('approve_once', undefined, 'turn_on')}
              >
                Approve and turn it on
              </button>
            </>
          ) : (
          <button
            type="button"
            className="btn btn--yes btn--tall"
            disabled={deciding || refusal !== null}
            onClick={() => decide('approve_once')}
          >
            {deciding ? <Spinner /> : <Check />}
            {deciding ? 'Deciding…' : accessLabel(approval) ?? 'Approve'}
          </button>
          )}
          {canRemember && approval.kind !== 'trigger' ? (
            <button
              type="button"
              className="btn btn--yes-quiet btn--tall"
              disabled={deciding || refusal !== null}
              onClick={() => decide('approve_for_session')}
              title={
                signIn
                  ? 'This agent signs in with this login from now on without asking, while you are here. Settings › Logins takes it back.'
                  : 'Yes to this exact call for the rest of this conversation. It ends with the conversation. An agent stops asking for good only by earning it: enough clean yeses, then an offer you keep.'
              }
            >
              {signIn ? 'Always for this agent' : 'Allow in this conversation'}
            </button>
          ) : null}
          {/* Deny is set apart from the two ways of saying yes, so it is never
              the button you hit by momentum. */}
          <span className="apr__actions-gap" />
          <button
            type="button"
            className="btn btn--deny btn--tall"
            disabled={deciding}
            onClick={() => setDenying(true)}
          >
            Deny
          </button>
        </div>
        </>
      )}
    </section>
  );
}
