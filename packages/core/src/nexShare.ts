/**
 * "Help make Lobstack cheaper" (Settings › Memory; approved design,
 * 2026-12-15; Brandon: "Nex is opt in."). When the person turns it on, and
 * only then, each finished run on the Lobstack runtime becomes one short row
 * for Nex, Lobstack's router: what kind of job it was, which models did it,
 * what it cost, and how it ended. Nothing else.
 *
 * THE ROW IS AN ALLOW-LIST
 *
 * `encodeNexRow` builds the row a field at a time from `NEX_ROW_SCHEMA` and
 * refuses anything else: a key that is not in the schema, a string that is
 * not one of a closed set or a fixed pattern, a number that is not a whole
 * non-negative one. There is no field a sentence fits in. The schema is typed
 * against `NexRunRow` (`{ [K in keyof NexRunRow]-?: ... }`), so a field added
 * to the type without a rule here does not compile, and nexShare.test.ts
 * walks the schema and the type together.
 *
 * NEVER IN IT: message text, file contents, file names, tool inputs or
 * outputs, names, emails, keys or URLs. The kind of job is worked out on this
 * computer from the run's own words (`classifyJob`), and only its label leaves.
 *
 * WHO IT IS
 *
 * `installId` is random, made on this computer, and replaced every calendar
 * month (UTC). It is not the account, the device or the workspace. The run's
 * own id is never sent: the Gateway knows that one (`x-lobstack-run-id`), so
 * sending it would tie the row to the account. `rowId` is fresh and random,
 * so a row sent again (a run undone after it went) replaces itself.
 */

/** The kinds of job, a closed list. The label is all that leaves the computer. */
export const NEX_JOB_TYPES = ['spreadsheet', 'email_draft', 'research', 'code_change', 'writing', 'planning', 'other'] as const;
export type NexJobType = (typeof NEX_JOB_TYPES)[number];

/** How a run ended, for the router: did the person say yes, no, or take it back. */
export const NEX_OUTCOMES = ['approved', 'turned_down', 'undone', 'no_approval_needed'] as const;
export type NexOutcome = (typeof NEX_OUTCOMES)[number];

/** The words the Memory screen and "See what was shared" use. */
export const NEX_JOB_WORDS: Record<NexJobType, string> = {
  spreadsheet: 'Spreadsheet',
  email_draft: 'Email draft',
  research: 'Research',
  code_change: 'Code change',
  writing: 'Writing',
  planning: 'Planning',
  other: 'Other',
};

export const NEX_OUTCOME_WORDS: Record<NexOutcome, string> = {
  approved: 'Approved',
  turned_down: 'Turned down',
  undone: 'Undone',
  no_approval_needed: 'No approval needed',
};

/** The row's wire version. */
export const NEX_ROW_VERSION = 1;

/** One finished run, as Nex sees it. Every field is listed in `NEX_ROW_SCHEMA`. */
export interface NexRunRow {
  v: typeof NEX_ROW_VERSION;
  /** Random, per row: a row sent again replaces itself. Never the run's id. */
  rowId: string;
  /** Random, per install, replaced each month. Never the account. */
  installId: string;
  /** The UTC day the run ended, `YYYY-MM-DD`. A day, not a time. */
  day: string;
  jobType: NexJobType;
  /** The models that answered, by id, at most `NEX_MAX_MODELS`. */
  models: string[];
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** What it cost, in whole millionths of a dollar. */
  costMicroUsd: number;
  outcome: NexOutcome;
  durationMs: number;
  /** How many steps it took. */
  steps: number;
}

/** The body of `POST /api/gateway/v1/runs-feedback`. */
export interface NexFeedbackBatch {
  rows: NexRunRow[];
}

export const NEX_MAX_MODELS = 8;
/** At most this many rows in one request; the site refuses more. */
export const NEX_MAX_BATCH = 500;

/** 32 lowercase hex digits: `installId`, `rowId`. */
export const NEX_ID_PATTERN = /^[0-9a-f]{32}$/;
export const NEX_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/**
 * A model id as the Gateway names one: `claude-sonnet-5`,
 * `anthropic/claude-sonnet-5`, `gpt-5.1-mini`. No spaces, no `@`, no `//`,
 * so neither a sentence, an email nor a URL passes.
 */
export const NEX_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/;

/** Prefixes keys are made with: a key is never a model, however it is shaped. */
const KEY_PREFIX = /^(sk|pk|rk|ghp|gho|ghs|ghu|github_pat|xox[abprs]|akia|lob|key|token|bearer)[-_]/i;
/** A file's name is never a model either. */
const FILE_END = /\.(xlsx?|csv|tsv|docx?|pdf|txt|md|json|ya?ml|png|jpe?g|gif|zip|html?|pptx?|key|pem|env)$/i;

/**
 * A model id, and not a key or a file name that happens to have its shape:
 * the pattern, no key prefix, no file ending, and no long random-looking part
 * (12 or more characters mixing letters and digits), which is what a key or a
 * token is made of and no model name is.
 */
export function isNexModelId(s: string): boolean {
  if (!NEX_MODEL_PATTERN.test(s) || s.includes('//') || KEY_PREFIX.test(s) || FILE_END.test(s)) return false;
  return s.split(/[/:._-]/).every((part) => part.length <= 24 && !(part.length >= 12 && /[a-z]/i.test(part) && /\d/.test(part)));
}

/** The largest whole number a field may carry (a token count, a cost, a time). */
const MAX_INT = Number.MAX_SAFE_INTEGER;

/** How one field is checked. None of them takes free text. */
export type NexFieldRule =
  | { kind: 'const'; value: number }
  | { kind: 'id' }
  | { kind: 'day' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'models' }
  | { kind: 'count' }
  /** A whole number, rounded to 2 significant figures. */
  | { kind: 'amount' }
  /** Milliseconds, rounded to whole seconds and then to 2 significant figures. */
  | { kind: 'duration' }
  /** A whole number, capped at `NEX_MAX_STEPS`. */
  | { kind: 'steps' };

/** The allow-list. Typed against the row, so every field of it has a rule here. */
export const NEX_ROW_SCHEMA: { readonly [K in keyof NexRunRow]-?: NexFieldRule } = {
  v: { kind: 'const', value: NEX_ROW_VERSION },
  rowId: { kind: 'id' },
  installId: { kind: 'id' },
  day: { kind: 'day' },
  jobType: { kind: 'enum', values: NEX_JOB_TYPES },
  models: { kind: 'models' },
  tokensIn: { kind: 'amount' },
  tokensOut: { kind: 'amount' },
  tokensCached: { kind: 'amount' },
  costMicroUsd: { kind: 'amount' },
  outcome: { kind: 'enum', values: NEX_OUTCOMES },
  durationMs: { kind: 'duration' },
  steps: { kind: 'steps' },
};

/*
 * ROUNDED, SO A ROW CANNOT BE MATCHED BACK
 *
 * The Gateway keeps each account's calls with their exact tokens and cost.
 * An exact figure here could be looked up there and tie a row to a person,
 * which is the one thing the switch promises cannot happen. So amounts go to
 * 2 significant figures (1,050 tokens -> 1,100; $0.004321 -> $0.0043), a run's
 * time to whole seconds and then 2 significant figures, and steps stop at 50.
 * A fixed rule, not noise, so the site can refuse a value that is not already
 * rounded (lobstack.ai src/lib/gateway/runsFeedback.ts does).
 */
export const NEX_MAX_STEPS = 50;

/** `n` to 2 significant figures: 7 -> 7, 1_050 -> 1_100, 98_765 -> 99_000. */
export function nexRound2(n: number): number {
  if (n < 100) return n;
  const f = 10 ** (Math.floor(Math.log10(n)) - 1);
  return Math.round(n / f) * f;
}

/** Milliseconds to whole seconds, then 2 significant figures, back in milliseconds. */
export function nexRoundDuration(ms: number): number {
  return nexRound2(Math.round(ms / 1000)) * 1000;
}

/** The fields, in the order they are written. */
export const NEX_ROW_FIELDS = Object.keys(NEX_ROW_SCHEMA) as Array<keyof NexRunRow>;

export class NexRowError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'NexRowError';
  }
}

function validDay(s: string): boolean {
  if (!NEX_DAY_PATTERN.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

function checkField(field: string, rule: NexFieldRule, value: unknown): unknown {
  const bad = (why: string): never => {
    throw new NexRowError(field, `${field} ${why}`);
  };
  switch (rule.kind) {
    case 'const':
      return value === rule.value ? value : bad(`must be ${rule.value}`);
    case 'id':
      return typeof value === 'string' && NEX_ID_PATTERN.test(value) ? value : bad('is not a random id');
    case 'day':
      return typeof value === 'string' && validDay(value) ? value : bad('is not a day');
    case 'enum':
      return typeof value === 'string' && rule.values.includes(value) ? value : bad('is not on the list');
    case 'count':
    case 'amount':
    case 'duration':
    case 'steps': {
      if (!(typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_INT)) return bad('is not a whole number');
      if (rule.kind === 'amount') return nexRound2(value);
      if (rule.kind === 'duration') return nexRoundDuration(value);
      if (rule.kind === 'steps') return Math.min(value, NEX_MAX_STEPS);
      return value;
    }
    case 'models': {
      if (!Array.isArray(value) || value.length > NEX_MAX_MODELS) return bad(`must be a list of at most ${NEX_MAX_MODELS} models`);
      const out: string[] = [];
      for (const m of value) {
        if (typeof m !== 'string' || !isNexModelId(m)) bad('carries something that is not a model id');
        if (!out.includes(m as string)) out.push(m as string);
      }
      return out;
    }
  }
}

/**
 * The row, or a `NexRowError`. Builds a new object from the schema alone: a
 * key the schema does not name is refused, not dropped, so a field somebody
 * adds without adding it here fails loudly in the tests instead of being sent.
 */
export function encodeNexRow(input: unknown): NexRunRow {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new NexRowError('row', 'row is not an object');
  const src = input as Record<string, unknown>;
  for (const k of Object.keys(src)) {
    if (!Object.prototype.hasOwnProperty.call(NEX_ROW_SCHEMA, k)) throw new NexRowError(k, `${k} is not a field Nex may receive`);
  }
  const out: Record<string, unknown> = {};
  for (const f of NEX_ROW_FIELDS) {
    if (!(f in src)) throw new NexRowError(f, `${f} is missing`);
    out[f] = checkField(f, NEX_ROW_SCHEMA[f], src[f]);
  }
  return out as unknown as NexRunRow;
}

/** A batch for the wire: every row through `encodeNexRow`, at most `NEX_MAX_BATCH`. */
export function encodeNexBatch(rows: readonly unknown[]): NexFeedbackBatch {
  if (rows.length > NEX_MAX_BATCH) throw new NexRowError('rows', `at most ${NEX_MAX_BATCH} rows at a time`);
  return { rows: rows.map(encodeNexRow) };
}

/* ------------------------------------------------------------------ */
/* The kind of job                                                     */
/* ------------------------------------------------------------------ */

/** What the classifier reads. All of it stays on this computer. */
export interface JobClassifierInput {
  /** The conversation's title. */
  title?: string | null;
  /** What the person asked for. */
  prompt?: string | null;
  /** The tools the run called, by name (`builtin/write_file`, `gmail.create_draft`). */
  tools?: readonly string[];
  /** The kinds of its steps (`plan`, `message`, `tool`...). */
  stepKinds?: readonly string[];
}

/*
 * Tools say more than words: a run that drafted an email in Gmail is an email
 * draft whatever it was asked. So tools are read first, then the words, then
 * the shape of the run. Each rule is a whole word or a stem, so "plan" does
 * not match "planet" and "sheet" does not match "sheets of paper" any less
 * than it should; it is a label, not a judgement.
 */
const TOOL_RULES: ReadonlyArray<[NexJobType, RegExp]> = [
  ['spreadsheet', /(sheet|xlsx|excel|csv|table\.|spreadsheet|airtable)/i],
  ['email_draft', /(gmail|outlook|e?mail|draft_?email|create_?draft|send_?message|resend)/i],
  ['code_change', /(git|apply_patch|edit_file|write_file|str_replace|github|pull_request|commit|run_tests|shell|terminal)/i],
  ['research', /(web_search|search|browse|browser|fetch|scrape|navigate|read_url)/i],
  ['planning', /(calendar|schedule|todo|task|linear|jira|asana|trello)/i],
  ['writing', /(docs?\b|docx|notion|write_doc|canvas|document)/i],
];

const WORD_RULES: ReadonlyArray<[NexJobType, RegExp]> = [
  ['spreadsheet', /\b(spreadsheets?|sheets?|excel|xlsx|csv|pivot|formulas?|columns?|rows?|budget)\b/i],
  ['email_draft', /\b(e-?mails?|inbox|reply to|follow[- ]up|newsletter|outreach)\b/i],
  ['code_change', /\b(code|bug|fix|refactor|function|repo|repository|pull request|pr|commit|deploy|typescript|python|javascript|tests?|compile|build)\b/i],
  ['research', /\b(research|find out|look up|compare|competitors?|sources?|summari[sz]e|what is|who is|investigate|market)\b/i],
  ['planning', /\b(plan|planning|roadmap|schedule|agenda|timeline|itinerary|steps|checklist|priorit(y|ies|i[sz]e))\b/i],
  ['writing', /\b(write|draft|rewrite|blog|post|article|copy|essay|proposal|memo|report|letter|caption|edit)\b/i],
];

/** The kind of job, from the run's own words, tools and steps. Never returns free text. */
export function classifyJob(input: JobClassifierInput): NexJobType {
  const tools = (input.tools ?? []).join(' ');
  if (tools) {
    for (const [label, re] of TOOL_RULES) if (re.test(tools)) return label;
  }
  const words = `${input.title ?? ''}\n${input.prompt ?? ''}`.slice(0, 4000);
  if (words.trim()) {
    for (const [label, re] of WORD_RULES) if (re.test(words)) return label;
  }
  if ((input.stepKinds ?? []).includes('plan')) return 'planning';
  return 'other';
}

/* ------------------------------------------------------------------ */
/* What the window sees                                                */
/* ------------------------------------------------------------------ */

/** One row that went, as this computer kept it. */
export interface NexSharedRow {
  row: NexRunRow;
  /** When it was sent. */
  sentAt: string;
}

/** Settings › Memory › Help make Lobstack cheaper. */
export interface NexShareView {
  on: boolean;
  /** Signed in to Lobstack: there is somewhere to send it. Off otherwise, whatever the switch says. */
  signedIn: boolean;
  /** Rows waiting for the next send. */
  waiting: number;
  /** Exactly the rows that went, newest first, from this computer's own copy. */
  shared: NexSharedRow[];
  lastSentAt: string | null;
  /** When the next send is due, if anything is waiting. */
  nextSendAt: string | null;
}

/** "$0.0418": a row's cost, as the list shows it -- to the hundredth of a cent under a dollar, so it reads as what went. */
export function nexCostWords(micro: number): string {
  const usd = micro / 1_000_000;
  if (usd === 0) return '$0';
  if (usd < 1) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}
