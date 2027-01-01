import { G } from '../desktop/p.js';
import { useEffect, useRef, useState } from 'react';
import { amountsDiffer, approveRefusal, isAstacInstall, parseMakeTarget, parseCheckoutDetail, parseCheckoutTarget, type Approval, type ApprovalKind, type CallNovelty, type CameFrom, type ProgramAsk, type CheckoutDetail } from '@harness/core';
import { AstacCardBody } from './AstacCard.js';
import { useActions, useAppState, useSimple, type Actions } from '../state/app.js';
import { humanTool, splitToolId } from '../lib/toolNames.js';
import { botById } from '../state/store.js';
import { formatRelative, parseJsonObject } from '../lib/format.js';
import { ArrowOut, Check, Spinner } from './Icon.js';
import { LobstackMark } from './LobstackMark.js';
import { BotSigil } from './Sigil.js';
import { botHueStyle } from '../lib/botColor.js';
import { CANT_UNDO, alwaysAsksLine, cantUndo, whyLine } from '../lib/approvalLines.js';
import { savedRule, type SavedRule } from '../lib/remembered.js';
import { SpendLimit } from './SpendLimit.js';
import { DiffView } from './DiffView.js';
import { renderMarkdown } from '../lib/markdown.js';
import { isInChatSetup, SetupCard } from './SetupCard.js';
import './approval.css';
import './credentials.css';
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
  /** A command's card: the saved keys it can read, each marked the first time this agent uses it (credentials.ts). */
  secrets?: Array<{ name: string; first: boolean }>;
  /** Where the request came from, when the run had read outside content first (core taint.ts): one plain line. */
  cameAfter?: string;
  /** A program's request: exactly what a yes does, and where its parts came from. */
  program?: ProgramAsk;
  cameFrom?: CameFrom[];
  /** Asked because of the always-ask rule (core hardAsks.ts): `delete`, `send` or `irreversible`. */
  hard?: string;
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
  url: 'Wants to open a web page',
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
  login: 'Wants to log in with a saved login',
  files: 'Wants to read a file on your computer',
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
  // Said once, under the heading, as a sentence.
  'cameAfter',
  'cameFrom',
  'program',
  'hard',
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

export function structuredDetail(approval: Approval): ApprovalDetail | null {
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

/* ------------------------------------------------------------------ */
/* Simple mode: the call in plain fields                               */
/* ------------------------------------------------------------------ */

/** A tool that sends or posts words to somebody. Read from its name only. */
const MESSAGE_TOOL = /(send|reply|forward|post|draft|email|mail|message|comment|chat|sms|dm)/i;

const TO_KEYS = ['to', 'recipient', 'recipients', 'to_email', 'email', 'channel', 'channel_id', 'channel_name', 'chat_id', 'conversation', 'conversation_id', 'user', 'username', 'phone', 'number'];
const SUBJECT_KEYS = ['subject', 'title', 'topic'];
const BODY_KEYS = ['text', 'body', 'message', 'content', 'markdown', 'text_body', 'body_text', 'plain', 'html', 'html_body'];

/** A value, said as text. Lists of plain values are joined; anything deeper stays JSON. */
function said(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((v) => typeof v !== 'object' || v === null)) return value.map(String).join(', ');
  if (Array.isArray(value) && value.every((v) => v && typeof v === 'object' && typeof (v as { email?: unknown }).email === 'string')) {
    return value.map((v) => (v as { email: string }).email).join(', ');
  }
  return JSON.stringify(value);
}

/** HTML mail is shown as its words: tags out, breaks kept. Never rendered as HTML. */
function htmlToText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/*
 * Money, said as money (UX sweep A-06: a $480 refund read `"amount": 48000`).
 * Only where the unit is certain -- a guessed unit is worse than the raw
 * number: a key that says it is in cents, or Stripe, whose amounts are always
 * in the currency's smallest unit. Anything else stays as it arrived.
 */
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);
const AMOUNT_KEY = /^(amount|unit_amount|amount_[a-z_]+|[a-z_]+_amount|price|total)$/i;
const CENTS_KEY = /(_cents|_minor|cents)$/i;

/** "$480.00 USD", or null when the value is not certainly money in minor units. */
export function moneyValue(key: string, value: unknown, args: Record<string, unknown>, server?: string): string | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  const minor = CENTS_KEY.test(key) || (server?.toLowerCase() === 'stripe' && AMOUNT_KEY.test(key));
  if (!minor) return null;
  const code = typeof args.currency === 'string' && /^[a-z]{3}$/i.test(args.currency) ? args.currency.toLowerCase() : CENTS_KEY.test(key) ? 'usd' : null;
  if (!code) return null;
  const major = ZERO_DECIMAL.has(code) ? value : value / 100;
  try {
    const text = new Intl.NumberFormat('en-US', { style: 'currency', currency: code.toUpperCase() }).format(major);
    return `${text} ${code.toUpperCase()}`;
  } catch {
    return null;
  }
}

/** `to_email` → "To email". */
function fieldLabel(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface PlainField {
  label: string;
  value: string;
  /** The message itself: shown as a block, wrapped in full. */
  long?: boolean;
}

/**
 * The fields a person is deciding about, in the order they would read them.
 *
 * For a message: To, Cc, Subject, then the words in full. For anything else:
 * each argument with a sentence-case label. Exported for its test.
 */
export function plainFields(tool: string, args: Record<string, unknown>, server?: string): PlainField[] {
  const pick = (keys: string[]): [string, unknown] | undefined => {
    for (const k of keys) {
      const hit = Object.keys(args).find((a) => a.toLowerCase() === k);
      if (hit !== undefined && said(args[hit]).trim()) return [hit, args[hit]];
    }
    return undefined;
  };
  if (MESSAGE_TOOL.test(tool)) {
    const out: PlainField[] = [];
    const used = new Set<string>();
    const to = pick(TO_KEYS);
    if (to) {
      out.push({ label: 'To', value: said(to[1]) });
      used.add(to[0]);
    }
    for (const k of ['cc', 'bcc']) {
      const hit = pick([k]);
      if (hit) {
        out.push({ label: k === 'cc' ? 'Cc' : 'Bcc', value: said(hit[1]) });
        used.add(hit[0]);
      }
    }
    const subject = pick(SUBJECT_KEYS);
    if (subject) {
      out.push({ label: 'Subject', value: said(subject[1]) });
      used.add(subject[0]);
    }
    const body = pick(BODY_KEYS);
    if (body) {
      const text = said(body[1]);
      out.push({ label: 'Message', value: /html/i.test(body[0]) ? htmlToText(text) : text, long: true });
      used.add(body[0]);
      // A mail sent as both text and HTML says it once.
      for (const k of BODY_KEYS) for (const a of Object.keys(args)) if (a.toLowerCase() === k) used.add(a);
    }
    if (out.length > 0) {
      // Anything else that would actually go with it (from, attachments...), briefly.
      for (const [k, v] of Object.entries(args)) {
        if (used.has(k) || !said(v).trim()) continue;
        out.push({ label: fieldLabel(k), value: said(v) });
      }
      return out;
    }
  }
  const money = Object.entries(args).some(([k, v]) => moneyValue(k, v, args, server) !== null);
  return Object.entries(args)
    .filter(([, v]) => said(v).trim() !== '')
    // Said once, inside the amount ("$480.00 USD"), when an amount used it.
    .filter(([k]) => !(money && k.toLowerCase() === 'currency'))
    .map(([k, v]) => {
      const value = moneyValue(k, v, args, server) ?? said(v);
      return { label: fieldLabel(k), value, long: value.length > 120 || value.includes('\n') };
    });
}

/** The call's own arguments: the payload the daemon passed through as `detail`. */
function callArgs(approval: Approval): Record<string, unknown> | null {
  return parseJsonObject(approval.detail);
}

/** Whether the plain fields read as a message someone will get: who it goes to, or its words. */
export function isMessageCall(tool: string, fields: readonly PlainField[]): boolean {
  return MESSAGE_TOOL.test(tool) && fields.some((f) => f.label === 'To' || f.label === 'Message');
}

/**
 * Simple mode's card body for a tool call.
 *
 * A MESSAGE (an email, a Slack post): the fields, plainly -- To, Subject,
 * the words in full -- since what it says is what the person is deciding
 * about; the JSON one click away.
 *
 * ANYTHING ELSE (a workflow re-run, a branch): the card's title and its one
 * plain line ("Use GitHub: rerun workflow") say what it does; the arguments
 * (Owner, Repo, Workflow, `payout-export.yml`) are the machinery, so they are
 * behind "Show details", folded by default (review fix: they were on the card
 * with a "Show details" under them, as if more were hidden than shown).
 * Nothing is dropped either way: opened, it is the plain fields and the same
 * table and payload Advanced shows. The link says what a click will do.
 */
function PlainCall({
  approval,
  advanced = false,
  children,
}: {
  approval: Approval;
  /**
   * Advanced (UX sweep A-06): the same labelled list, always shown, since an
   * engineer reads the arguments too; the raw table and JSON are behind the
   * fold. The tool id is already on the card's own line there, so the fold
   * holds only the raw detail.
   */
  advanced?: boolean;
  children: JSX.Element | null;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const args = callArgs(approval);
  const tool = splitToolId(approval.target)?.tool ?? approval.target;
  const fields = args ? plainFields(tool, args, splitToolId(approval.target)?.server) : [];
  // UX 15: the tool's name is machinery too, so it is folded with the rest.
  if (fields.length === 0) return advanced ? children : <SimpleFold target={approval.target}>{children}</SimpleFold>;
  const id = splitToolId(approval.target);
  const message = advanced || isMessageCall(tool, fields);
  const table = (
    <dl className="apr__plain">
      {fields.map((f, i) => (
        <div key={`${f.label}-${i}`} className={`apr__field${f.long ? ' is-long' : ''}`}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
  const hidden = (
    <>
      {advanced ? null : <ToolLine target={approval.target} plain={id ? humanTool(id.server, id.tool, 'ask') : null} />}
      {message ? null : table}
      {children}
    </>
  );
  return (
    <div className="apr__plain-wrap">
      {message ? table : null}
      <button type="button" className="linkish apr__details" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide details' : 'Show details'}
      </button>
      {open ? <div className="apr__raw">{hidden}</div> : null}
    </div>
  );
}

/**
 * Simple mode's fold for the machinery of a request (UX 15): the tool's
 * name, the command, the diff. The card leads with its one plain sentence;
 * everything Advanced shows is one click away, never gone.
 */
function SimpleFold({ target, children }: { target: string; children: JSX.Element | null }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <div className="apr__plain-wrap">
      <button type="button" className="linkish apr__details" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide details' : 'Show details'}
      </button>
      {open ? (
        <div className="apr__raw">
          {target ? <ToolLine target={target} plain={toolPlain(target)} /> : null}
          {children}
        </div>
      ) : null}
    </div>
  );
}

function toolPlain(target: string): string | null {
  const id = splitToolId(target);
  return id ? humanTool(id.server, id.tool, 'ask') : null;
}

/** Inside the fold: what the call is in words, then its id as Advanced writes it. */
function ToolLine({ target, plain }: { target: string; plain: string | null }): JSX.Element {
  return (
    <p className="apr__target">
      {plain ? <span className="apr__target--plain">{plain} · </span> : null}
      {target}
    </p>
  );
}

/** The kinds whose card, in Simple, folds its tool name and detail behind "Show details" (UX 15). */
/**
 * The top line of every approval card (UX 16), the plan card's too: the
 * agent's own face, its name, what kind of thing it asks, when.
 */
/**
 * Who is asking, what kind of thing, and when. Inside an agent's group in the
 * Approvals inbox the group's own header already names the agent, so the card
 * drops its face and name there (`grouped`) and keeps only what and when; a
 * card on its own -- in the conversation, a delegated plan -- keeps both.
 */
export function ApprovalHead({ botId, name, ask, when, grouped = false }: { botId: string; name?: string; ask: string; when?: string; grouped?: boolean }): JSX.Element {
  if (grouped) {
    return (
      <header className="apr__head apr__head--grouped">
        <span className="apr__who">
          <span className="apr__ask">{ask}</span>
          {when ? <span className="apr__ask">{when}</span> : null}
        </span>
      </header>
    );
  }
  return (
    <header className="apr__head">
      {/* No waiting dot on the face: the card itself is the ask. */}
      <BotSigil id={botId} name={name} size={22} className="apr__face" />
      <span className="apr__who">
        <span className="apr__name" style={botHueStyle(botId)}>
          {name ?? 'An agent'}
        </span>
        <span className="apr__ask">{ask.charAt(0).toLowerCase() + ask.slice(1)}</span>
        {when ? <span className="apr__ask">{when}</span> : null}
      </span>
    </header>
  );
}

/**
 * The saved rule under a remembered yes (UX 20): "Saved: Ledger can read
 * Desktop/Q3 for you · Undo · Permissions". Undo removes the grant the way
 * Settings does; once it has, the line says so. A yes for this conversation
 * keeps nothing, so it has neither.
 */
export function SavedLine({ approval, saved, name }: { approval: Approval; saved: SavedRule; name: string }): JSX.Element {
  const actions = useActions();
  const [phase, setPhase] = useState<'saved' | 'undoing' | 'undone'>('saved');
  if (phase === 'undone') {
    return (
      <span className="apr__saved is-undone" role="status">
        Taken back. {name} asks again next time.
      </span>
    );
  }
  return (
    <span className="apr__saved">
      <span className="apr__saved-text" title={approval.rememberRule ?? undefined}>
        {saved.text}
      </span>
      {saved.kind !== 'conversation' ? (
        <button
          type="button"
          className="linkish apr__undo"
          disabled={phase === 'undoing'}
          onClick={() => {
            setPhase('undoing');
            void actions.undoRemembered(approval).then((ok) => setPhase(ok ? 'undone' : 'saved'));
          }}
        >
          {phase === 'undoing' ? 'Undoing…' : 'Undo'}
        </button>
      ) : null}
      {saved.where ? (
        <button type="button" className="linkish apr__where" onClick={() => actions.store.openSettings(saved.where!)}>
          {saved.where === 'permissions' ? 'Permissions' : 'Vault'}
        </button>
      ) : null}
    </span>
  );
}

export const FOLDED_IN_SIMPLE: ReadonlySet<Approval['kind']> = new Set<Approval['kind']>(['mcp', 'custom_tool', 'write', 'shell']);

/**
 * Simple mode's line under the title for a file an agent made: what it is,
 * not the tool and its argument (`post_document Planning meeting`). Null when
 * the output tool is not one of these.
 */
const OUTPUT_LABEL: Record<string, string> = {
  post_document: 'Make a document',
  post_slides: 'Make a slide deck',
  post_spreadsheet: 'Make a spreadsheet',
  post_sheet: 'Make a spreadsheet',
};

export function outputLabel(target: string): string | null {
  return OUTPUT_LABEL[target.split(' ')[0] ?? ''] ?? null;
}

/**
 * Simple mode's card body for a file an agent made: the document as it will
 * read, and its source one click away. The detail is the markdown the output
 * tool was given (server/src/outputTools.ts).
 */
function PlainDocument({ detail }: { detail: string }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <div className="apr__plain-wrap">
      <div className="apr__doc prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(detail) }} />
      <button type="button" className="linkish apr__details" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide details' : 'Show details'}
      </button>
      {open ? (
        <div className="apr__raw">
          <pre className="code">{detail}</pre>
        </div>
      ) : null}
    </div>
  );
}

function Detail({ approval }: { approval: Approval }): JSX.Element | null {
  const simple = useSimple();
  if (simple && approval.kind === 'artifact' && approval.detail) {
    return <PlainDocument detail={approval.detail} />;
  }
  if (simple && (approval.kind === 'mcp' || approval.kind === 'custom_tool')) {
    return (
      <PlainCall approval={approval}>
        <RawDetail approval={approval} />
      </PlainCall>
    );
  }
  if (simple && (approval.kind === 'write' || approval.kind === 'shell')) {
    return (
      <SimpleFold target={approval.target}>
        <RawDetail approval={approval} />
      </SimpleFold>
    );
  }
  if (approval.kind === 'mcp' || approval.kind === 'custom_tool') {
    return (
      <PlainCall approval={approval} advanced>
        <RawDetail approval={approval} />
      </PlainCall>
    );
  }
  return <RawDetail approval={approval} />;
}

/**
 * A file or folder on the computer: where it is, then what the daemon says
 * about it (its size; that a .env file's values are hidden). In Simple the
 * heading already says where, so only the notes.
 */
function FilesDetail({ detail }: { detail: string }): JSX.Element | null {
  const simple = useSimple();
  const [path, ...notes] = detail.split('\n').filter((l) => l.trim());
  if (!path) return null;
  return (
    <div className="apr-files">
      {simple ? null : <p className="apr-files__path">{path}</p>}
      {notes.map((n) => (
        <p key={n} className="apr-files__note">
          {n}
        </p>
      ))}
    </div>
  );
}

function RawDetail({ approval }: { approval: Approval }): JSX.Element | null {
  if (isAstacInstall(approval)) return approval.detail ? <AstacCardBody detail={approval.detail} /> : null;
  if (approval.kind === 'files') {
    return approval.detail ? <FilesDetail detail={approval.detail} /> : null;
  }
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

/**
 * A saved card or bank account filled at a checkout (server checkoutTools.ts).
 * The site and the page's total were read from the page by the browser; the
 * stated amount is the agent's. Both amounts show when they differ, in plain
 * words and no alarm colour: the person decides.
 */
function CheckoutBody({
  detail,
  kind,
  cvc,
  setCvc,
}: {
  detail: CheckoutDetail;
  kind: 'card' | 'bank';
  cvc: string;
  setCvc: (v: string) => void;
}): JSX.Element {
  const differs = amountsDiffer(detail.statedAmount, detail.pageAmount);
  const stated = detail.statedAmount !== 'not stated';
  return (
    <div className="cko">
      <dl className="cko__list">
        <div className="cko__row">
          <dt>Site</dt>
          <dd className="cko__site">
            {detail.merchant}
            <span className="cko__path" title={detail.page}>
              {pathOf(detail.page)}
            </span>
          </dd>
        </div>
        {stated || detail.pageAmount ? (
          <div className="cko__row">
            <dt>Amount</dt>
            <dd className="cko__amount">{stated ? detail.statedAmount : detail.pageAmount}</dd>
          </div>
        ) : null}
        <div className="cko__row">
          <dt>{kind === 'card' ? 'Card' : 'Account'}</dt>
          <dd>{detail.method}</dd>
        </div>
      </dl>
      {detail.platform ? (
        <p className="cko__differs">
          {detail.merchant} is {detail.platform}, used by many sellers. It does not tell you who gets paid: check the payee on
          the page before you say yes.
        </p>
      ) : null}
      {differs ? (
        <p className="cko__differs">
          The page shows {detail.pageAmount}, not {detail.statedAmount}. Check the total before you say yes.
        </p>
      ) : null}
      {kind === 'card' && detail.needsCvc ? (
        <label className="cko__cvc">
          <span className="label">Security code</span>
          <input
            className="field crf__mono"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            placeholder="CVC"
            value={cvc}
            onChange={(e) => setCvc(e.target.value.replace(/\D+/g, '').slice(0, 4))}
          />
          <span className="hint">Used for this payment only, never saved.</span>
        </label>
      ) : null}
      <p className="cko__note">
        {detail.merchant} receives your full {kind === 'card' ? 'card' : 'account'} details as soon as they’re filled, even if
        nothing is paid. The app fills them on this page only and does not press Pay: your agent does that next, and asks you.
      </p>
    </div>
  );
}

/** The page's path and query, shown under its site: on a shared host they say whose checkout it is. */
function pathOf(page: string): string {
  try {
    const u = new URL(page);
    const p = `${u.pathname}${u.search}`;
    return p.length > 72 ? `${p.slice(0, 71)}…` : p;
  } catch {
    return '';
  }
}

/** A command's card: which saved keys it can read. Neutral, under the command. */
function CommandKeys({ keys }: { keys: Array<{ name: string; first: boolean }> }): JSX.Element {
  return (
    <div className="cmd-keys">
      <p className="cmd-keys__line">
        <span>Gets your saved {keys.length === 1 ? 'key' : 'keys'}</span>
        {keys.map((k) => (
          <span key={k.name} className="chip crf__mono">
            {k.name}
            {k.first ? ' · first time' : ''}
          </span>
        ))}
      </p>
      <p className="cmd-keys__warn">This command can send {keys.length === 1 ? 'it' : 'these'} anywhere. Approve only if you trust what it does with {keys.length === 1 ? 'it' : 'them'}.</p>
    </div>
  );
}

/** The button for a bot's request for access says what it does. Null for every other card. */
function accessLabel(approval: Approval): string | null {
  /* Our action, so capitalised: the app logs in, the agent does not see how. */
  if (approval.kind === 'login') return 'Log In';
  if (approval.kind === 'files') return 'Allow once';
  if (approval.kind !== 'setup') return null;
  if (approval.target.startsWith('request_repo_binding:')) return 'Add repository';
  if (approval.target.startsWith('request_connector_writes:')) return 'Allow changes';
  if (approval.target === 'request_computer_control') return 'Yes, for this task';
  return null;
}

/**
 * The learning chip in words (UX sweep A-41): "8 of 10 toward asking less"
 * left a person to work out what 10 meant. It says "offers", not "stops":
 * at the last yes the agent offers, and the person keeps or rejects it.
 */
export function towardLessLine({ have, need }: { have: number; need: number }): string {
  const left = Math.max(0, need - have);
  if (left === 0) return 'It can offer to stop asking for this';
  return `${left} more ${left === 1 ? 'yes' : 'yeses'} and it offers to stop asking`;
}

/**
 * "Approve and remember…" (UX sweep A-07): one button where there were three
 * names for the same idea ("Allow in this conversation", "Always for this
 * agent", "Allow this folder for …"). It opens a menu that names the scope
 * and says how it is taken back, so a standing yes is never one click from
 * momentum.
 */
function RememberMenu({
  scope,
  disabled,
  onPick,
}: {
  scope: { label: string; says: string };
  disabled: boolean;
  onPick: () => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: MouseEvent): void => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    globalThis.document?.addEventListener('mousedown', away);
    globalThis.document?.addEventListener('keydown', esc, true);
    return () => {
      globalThis.document?.removeEventListener('mousedown', away);
      globalThis.document?.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  return (
    <span className="apr__remember" ref={wrap}>
      <button
        type="button"
        className="btn btn--tall"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        Approve and remember…
      </button>
      {open ? (
        <span className="apr__remember-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="apr__remember-item"
            autoFocus
            onClick={() => {
              setOpen(false);
              onPick();
            }}
          >
            <span className="apr__remember-label">{scope.label}</span>
            <span className="apr__remember-says">{scope.says}</span>
          </button>
        </span>
      ) : null}
    </span>
  );
}

/** How long a fresh yes shows the happy Lob. Brief: it is a moment. */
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
/**
 * "Approved: …", with the way to the conversation it was asked in (UX 6).
 * One at a time: approving five in a row replaces the notice rather than
 * stacking five over the next card's buttons.
 */
export function toastApproved(actions: Actions, approval: Approval): void {
  for (const t of actions.store.getSnapshot().toasts) if (t.mark === 'approved') actions.store.dismissToast(t.id);
  actions.store.toast(
    'info',
    `Approved: ${approval.intention}`,
    { label: 'Open conversation', run: () => void actions.openThread(approval.threadId) },
    'approved',
  );
}

/**
 * A request whose answer is more than yes or no -- an app or skill to set up,
 * a saved card at a checkout (a security code), a new trigger (on or off) --
 * keeps its whole card on the Approvals page; every other one is the page's
 * short card (ApprovalInbox.tsx, approved design 2026-12-15).
 */
export function needsFullCard(approval: Approval): boolean {
  /* What a new agent could do is the whole question: never a yes to its name alone. */
  if (isInChatSetup(approval) || isAstacInstall(approval)) return true;
  if (approval.kind === 'payment' && parseCheckoutTarget(approval.target)) return true;
  return approval.kind === 'trigger' && approval.target.startsWith('trigger:new:');
}

export function ApprovalCard(props: Parameters<typeof GenericApprovalCard>[0]): JSX.Element {
  /* An app or a skill the agent asked for is its own card, the same in the thread and the inbox (SetupCard.tsx). */
  if (isInChatSetup(props.approval)) {
    return (
      <div className="sfc-list sfc-list--inbox">
        <SetupCard approval={props.approval} />
      </div>
    );
  }
  return <GenericApprovalCard {...props} />;
}

function GenericApprovalCard({
  approval,
  showContext = false,
  grouped = false,
  selected = false,
  denyOpen,
  onDenyOpenChange,
  busy = false,
}: {
  approval: Approval;
  showContext?: boolean;
  /** Inside an agent's group in the inbox, under a header that names the agent. */
  grouped?: boolean;
  selected?: boolean;
  denyOpen?: boolean;
  onDenyOpenChange?: (open: boolean) => void;
  /** A decision started from outside the card -- the inbox's keyboard. */
  busy?: boolean;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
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
  /* A saved card or bank account filled at a checkout: its own body, its own button, and a security code box when the page asks. */
  const checkoutOf = approval.kind === 'payment' ? parseCheckoutTarget(approval.target) : null;
  const checkout = checkoutOf ? parseCheckoutDetail(approval.detail) : null;
  const [cvc, setCvc] = useState('');
  const [cvcNote, setCvcNote] = useState<string | null>(null);
  const bot = botById(state, approval.botId);
  const why = whyLine(state.liveRuns[approval.runId]?.prompt);
  const structured = structuredDetail(approval);
  const alwaysAsks = approval.state === 'pending' ? alwaysAsksLine(approval.detailJson) : null;
  const towardLess = structured?.towardAskingLess && typeof structured.towardAskingLess.have === 'number' ? structured.towardAskingLess : null;
  /* A saved login's standing yes is "Always for this agent", kept on the login, whatever the engine offers. */
  const signIn = approval.kind === 'login';
  /* A file on the computer: the standing yes is the folder, for this agent, kept until Settings › Permissions takes it back. */
  const files = approval.kind === 'files';
  const canRemember = signIn || structured?.canRememberForSession !== false;
  /* A tool call's target is its id, `resend/send-email`; simple mode says it as words. */
  const toolId = approval.kind === 'mcp' || approval.kind === 'custom_tool' ? splitToolId(approval.target) : null;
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
        if (ok && showContext && decision !== 'deny') toastApproved(actions, approval);
      })
      .finally(() => setDecidingSelf(false));
  };
  /* The security code goes to the daemon first (`secure.cvc`), for this one fill; then the yes. */
  const approveCheckout = (): void => {
    if (deciding) return;
    if (!cvc) return decide('approve_once');
    setDecidingSelf(true);
    void actions.holdCvc(approval.id, cvc).then((held) => {
      setDecidingSelf(false);
      if (!held.ok) return setCvcNote(held.message);
      setCvc('');
      decide('approve_once');
    });
  };
  /* Setting up a new trigger: "yes" comes in two strengths, and off is the default one. */
  const creatingTrigger = approval.kind === 'trigger' && approval.target.startsWith('trigger:new:');

  if (approval.state !== 'pending') {
    const saved = savedRule(approval, bot?.name ?? 'This agent');
    const verb =
      approval.state === 'granted' ? 'Approved' : approval.state === 'denied' ? 'Denied' : 'Expired';
    return (
      <p className={`apr--resolved apr--${approval.state}`}>
        {/* The moment of a yes: the app's Lob, happy, for a few seconds beside
            the gold stamp (the gold is the stamp's, never Lob's); then the
            line is just the stamp, like every older one above it. */}
        {justApproved ? <LobstackMark size={16} className="apr__mark" /> : null}
        <span className="apr__verb">
          {verb}
          {earnedGrant(approval) ? ' by an earned permission' : shared && approval.decidedByName ? ` by ${approval.decidedByName}` : ''}
          {approval.decidedVia && approval.decidedViaLabel ? ` from ${approval.decidedViaLabel}` : ''}
        </span>
        <span className="apr__resolved-text">{approval.intention}</span>
        <span className="apr__when">{formatRelative(approval.decidedAt ?? approval.createdAt)}</span>
        {/* UX 20: what a remembered yes kept, with Undo and where Settings keeps it. */}
        {saved ? <SavedLine approval={approval} saved={saved} name={bot?.name ?? 'This agent'} /> : null}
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
      {/* UX 16: one layout for every card -- who (the agent's own Lob, in
          its colour, eyes up while it waits), what, why, and a warning only
          when it is true. The plan card (JobCard) draws the same lines. */}
      <ApprovalHead
        botId={approval.botId}
        name={bot?.name}
        ask={checkoutOf ? (checkoutOf.kind === 'card' ? 'Wants to fill a saved card at a checkout' : 'Wants to fill a saved bank account') : approval.kind === 'files' && approval.target.startsWith('save:') ? 'Wants to save a file on your computer' : KIND_ASK[approval.kind]}
        when={formatRelative(approval.createdAt)}
        grouped={grouped}
      />
      <h3 className="apr__intent">{approval.intention}</h3>
      {why ? <p className="apr__why">{why}</p> : null}
      {/* Where it came from, when the agent had read a page, a file or a teammate's message first: plain, never red. */}
      {typeof structured?.cameAfter === 'string' && structured.cameAfter ? <p className="apr__why apr__from">{structured.cameAfter}</p> : null}
      {/* Why it asked when a setting would have let it through (core hardAsks.ts): one muted line, never gold or red. */}
      {alwaysAsks ? <p className="apr__why apr__always">{alwaysAsks}</p> : null}

      {/* A login's target is its id (`login:lgn_…`); the heading already names the site and the user. */}
      {approval.kind === 'trigger' || approval.kind === 'login' || approval.kind === 'files' || isAstacInstall(approval) || checkout || parseMakeTarget(approval.target) || (simple && FOLDED_IN_SIMPLE.has(approval.kind)) ? null : simple && approval.kind === 'artifact' ? (
        outputLabel(approval.target) ? <p className="apr__target apr__target--plain">{outputLabel(approval.target)}</p> : null
      ) : (
        <p className={`apr__target${simple && toolId ? ' apr__target--plain' : ''}`} title={simple && toolId ? approval.target : undefined}>
          {simple && toolId ? humanTool(toolId.server, toolId.tool, 'ask') : approval.target}
        </p>
      )}

      <WhatIsNew novelty={structured?.novelty} />

      <p className="apr__meta">
        {shared && approval.startedBy ? <span>Started by {approval.startedBy}</span> : null}
        {structured?.server && approval.kind !== 'trigger' && !(simple && toolId) ? <span>{structured.server}</span> : null}
        {structured?.readOnly ? <span className="chip chip--ok">read-only</span> : null}
        {towardLess ? (
          <span className="chip apr__toward" title="Each clean yes to exactly this counts. At the last one, over a few days, the agent offers to stop asking for it beyond this conversation. You keep or reject the offer.">
            {towardLessLine(towardLess)}
          </span>
        ) : null}
        {showContext && bot ? (
          <button
            type="button"
            className="apr__context"
            onClick={() => void actions.openThread(approval.threadId)}
          >
            Open the conversation
            <ArrowOut size={11} />
          </button>
        ) : null}
      </p>

      {checkout && checkoutOf ? <CheckoutBody detail={checkout} kind={checkoutOf.kind} cvc={cvc} setCvc={setCvc} /> : <Detail approval={approval} />}
      {approval.kind === 'shell' && structured?.secrets?.length ? <CommandKeys keys={structured.secrets} /> : null}
      {cvcNote ? <p className="apr__notice">{cvcNote}</p> : null}
      {/* A card that spends: the agent's limit this month, when it has one (approved design, 2026-12-15). */}
      {approval.state === 'pending' ? <SpendLimit approval={approval} /> : null}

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
            Not Now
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
                title="Save it switched off. Turn it on from Automations when you are ready."
              >
                {deciding ? <Spinner /> : <Check />}
                {deciding ? 'Deciding…' : 'Approve, Leave It Off'}
              </button>
              <button
                type="button"
                className="btn btn--tall"
                disabled={deciding || refusal !== null}
                onClick={() => decide('approve_once', undefined, 'turn_on')}
              >
                Approve and Turn It On
              </button>
            </>
          ) : (
          <button
            type="button"
            className="btn btn--yes btn--tall"
            disabled={deciding || refusal !== null || (checkout?.needsCvc === true && cvc.length > 0 && cvc.length < 3)}
            onClick={() => (checkout ? approveCheckout() : decide('approve_once'))}
          >
            {deciding ? <Spinner /> : <Check />}
            {deciding ? 'Deciding…' : checkoutOf ? (checkoutOf.kind === 'card' ? 'Fill Card' : 'Fill Account') : accessLabel(approval) ?? 'Approve'}
          </button>
          )}
          {canRemember && approval.kind !== 'trigger' && approval.kind !== 'payment' ? (
            <RememberMenu
              disabled={deciding || refusal !== null}
              scope={
                signIn
                  ? { label: 'Always, for this agent', says: 'This agent signs in with this login from now on without asking, while you are here. Settings › Vault takes it back.' }
                  : files
                    ? { label: `This folder, for ${bot?.name ?? 'this agent'}`, says: 'This agent reads files in this folder from now on without asking. Settings › Permissions takes it back.' }
                    : { label: 'For the rest of this conversation', says: 'Yes to this exact request until the conversation ends. An agent stops asking for good only by earning it: enough clean yeses, then an offer you keep.' }
              }
              onPick={() => decide('approve_for_session')}
            />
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
            Not Now
          </button>
          {cantUndo(approval, structured?.readOnly === true) ? <span className="apr__warn"><G i="warn" s={14} />{CANT_UNDO}</span> : null}
        </div>
        </>
      )}
    </section>
  );
}
