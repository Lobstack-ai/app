/**
 * "Help make Lobstack cheaper" (Settings › Memory; approved design,
 * 2026-12-15; Brandon: "Nex is opt in."). When the computer's owner turns it
 * on, and only then, finished runs on the Lobstack runtime are counted on this
 * computer and, once a week, sent to Nex, Lobstack's router, as WEEKLY TOTALS:
 * one row per (week, kind of job, model, outcome) with how many runs, and the
 * median and 90th percentile of cost, tokens and time. Never a row per run.
 *
 * WHAT THIS DOES AND DOES NOT PROMISE (second review, 2026-12-15)
 *
 * Lobstack bills every run on the Lobstack runtime, per account, so it
 * already knows which models those runs used and what they cost. Any summary
 * of them could be matched against that billing, so nothing here claims the
 * rows cannot be tied to a person. What this adds is two things Lobstack did
 * not have: the kind of job, and whether it was approved. It is kept to the
 * minimum: weekly totals, never a row per run; every number a 1-2-5 bucket;
 * a group of fewer than 5 runs folded into the week's `other` group; one
 * batch per ISO week, each with its own random install id; not stored with
 * the account. The words on screen say exactly this (MemoryShare.tsx).
 *
 * THE ROW IS AN ALLOW-LIST
 *
 * `encodeNexRow` builds the row a field at a time from `NEX_ROW_SCHEMA`, which
 * is typed against `NexWeekRow` (`{ [K in keyof NexWeekRow]-?: rule }`), and
 * refuses any key it does not name. No field takes free text: the model is a
 * catalogue id or `other`, everything else a closed list, a pattern or a
 * bucketed number.
 *
 * NEVER IN IT: message text, file contents, file names, tool inputs or
 * outputs, names, emails, keys, URLs, run ids or times finer than a week.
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

/** The row's wire version: 2 is weekly totals (1, a row per run, never shipped). */
export const NEX_ROW_VERSION = 2;

/** A model not in the Gateway's catalogue (a fine-tune, a model of your own) is sent as this. */
export const NEX_OTHER_MODEL = 'other';

/** One week's runs of one kind, on one model, with one outcome. */
export interface NexWeekRow {
  v: typeof NEX_ROW_VERSION;
  /** Random, per row, so the site can refuse the same row twice. */
  rowId: string;
  /** The ISO week the runs ended in: `2026-W51`. Nothing finer. */
  week: string;
  jobType: NexJobType;
  /** A Gateway catalogue model id, or `other`. */
  model: string;
  outcome: NexOutcome;
  /** How many runs, as a 1-2-5 bucket. */
  runs: number;
  /** Cost per run, in millionths of a dollar: median and 90th percentile, bucketed. */
  costP50: number;
  costP90: number;
  /** Tokens per run (in and out): median and 90th percentile, bucketed. */
  tokensP50: number;
  tokensP90: number;
  /** Seconds per run: median and 90th percentile, bucketed. */
  secondsP50: number;
  secondsP90: number;
}

/** The body of `POST /api/gateway/v1/runs-feedback`. */
export interface NexFeedbackBatch {
  /** Random, new for every batch: no two batches share one. */
  installId: string;
  rows: NexWeekRow[];
}

/** At most this many rows in one request; the site refuses more. */
export const NEX_MAX_BATCH = 500;

/** 32 lowercase hex digits: `installId`, `rowId`. */
export const NEX_ID_PATTERN = /^[0-9a-f]{32}$/;
/** An ISO week: `2026-W51`. */
export const NEX_WEEK_PATTERN = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
/**
 * A model id as the Gateway names one: `claude-sonnet-5`, `gpt-5.1-mini`.
 * The shape is only the first check: the service maps anything that is not in
 * the Gateway's own catalogue to `other` before it is encoded.
 */
export const NEX_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,95}$/;

/** Prefixes keys are made with: a key is never a model, however it is shaped. */
const KEY_PREFIX = /^(sk|pk|rk|ghp|gho|ghs|ghu|github_pat|xox[abprs]|akia|lob|key|token|bearer)[-_]/i;
/** A file's name is never a model either. */
const FILE_END = /\.(xlsx?|csv|tsv|docx?|pdf|txt|md|json|ya?ml|png|jpe?g|gif|zip|html?|pptx?|key|pem|env)$/i;

/** A model id's shape, and not a key or a file name that happens to have it. */
export function isNexModelId(s: string): boolean {
  if (!NEX_MODEL_PATTERN.test(s) || s.includes('//') || KEY_PREFIX.test(s) || FILE_END.test(s)) return false;
  return s.split(/[/._-]/).every((part) => part.length <= 24 && !(part.length >= 12 && /[a-z]/i.test(part) && /\d/.test(part)));
}

/** The model as it may be sent: in the catalogue, else `other`. */
export function nexModel(model: string | null | undefined, catalogue: ReadonlySet<string>): string {
  const m = (model ?? '').trim();
  return m && catalogue.has(m) && isNexModelId(m) ? m : NEX_OTHER_MODEL;
}

/* ------------------------------------------------------------------ */
/* Buckets and weeks                                                   */
/* ------------------------------------------------------------------ */

/**
 * The nearest 1-2-5 bucket (0, 1, 2, 5, 10, 20, 50, ...), nearest on a log
 * scale: 3 -> 2, 4 -> 5, 1_050 -> 1_000, 4_321 -> 5_000. Whole and
 * non-negative in, a bucket out.
 */
export function nexBucket(n: number): number {
  if (!Number.isFinite(n) || n < 1) return 0;
  const d = 10 ** Math.floor(Math.log10(n));
  const m = n / d;
  const k = m < Math.SQRT2 ? 1 : m < Math.sqrt(10) ? 2 : m < Math.sqrt(50) ? 5 : 10;
  return k * d;
}

/** Whether `n` is already a bucket: what the site checks. */
export function isNexBucket(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0 && nexBucket(n) === n;
}

/** The ISO week a moment falls in, `2026-W51` (UTC). */
export function isoWeek(at: Date | string | number): string {
  const d = new Date(at);
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - dow);
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/* The allow-list                                                      */
/* ------------------------------------------------------------------ */

/** How one field is checked. None of them takes free text. */
export type NexFieldRule =
  | { kind: 'const'; value: number }
  | { kind: 'id' }
  | { kind: 'week' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'model' }
  /** A whole number, put in its 1-2-5 bucket. */
  | { kind: 'bucket' };

export const NEX_ROW_SCHEMA: { readonly [K in keyof NexWeekRow]-?: NexFieldRule } = {
  v: { kind: 'const', value: NEX_ROW_VERSION },
  rowId: { kind: 'id' },
  week: { kind: 'week' },
  jobType: { kind: 'enum', values: NEX_JOB_TYPES },
  model: { kind: 'model' },
  outcome: { kind: 'enum', values: NEX_OUTCOMES },
  runs: { kind: 'bucket' },
  costP50: { kind: 'bucket' },
  costP90: { kind: 'bucket' },
  tokensP50: { kind: 'bucket' },
  tokensP90: { kind: 'bucket' },
  secondsP50: { kind: 'bucket' },
  secondsP90: { kind: 'bucket' },
};

/** The fields, in the order they are written. */
export const NEX_ROW_FIELDS = Object.keys(NEX_ROW_SCHEMA) as Array<keyof NexWeekRow>;

export class NexRowError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'NexRowError';
  }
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
    case 'week':
      return typeof value === 'string' && NEX_WEEK_PATTERN.test(value) ? value : bad('is not an ISO week');
    case 'enum':
      return typeof value === 'string' && rule.values.includes(value) ? value : bad('is not on the list');
    case 'model':
      return typeof value === 'string' && (value === NEX_OTHER_MODEL || isNexModelId(value)) ? value : bad('is not a model id');
    case 'bucket':
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? nexBucket(value) : bad('is not a whole number');
  }
}

/**
 * The row, or a `NexRowError`. Builds a new object from the schema alone: a
 * key the schema does not name is refused, not dropped. Numbers come out in
 * their buckets, so encoding twice changes nothing.
 */
export function encodeNexRow(input: unknown): NexWeekRow {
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
  return out as unknown as NexWeekRow;
}

/** The group a row stands for. Two rows of one batch may not share one. */
export function nexGroupKey(r: Pick<NexWeekRow, 'week' | 'jobType' | 'model' | 'outcome'>): string {
  return `${r.week}|${r.jobType}|${r.model}|${r.outcome}`;
}

/** A batch for the wire: one week, a fresh install id, at most `NEX_MAX_BATCH` rows, no row id or group twice. */
export function encodeNexBatch(batch: { installId: unknown; rows: readonly unknown[] }): NexFeedbackBatch {
  const keys = Object.keys(batch);
  if (keys.some((k) => k !== 'installId' && k !== 'rows')) throw new NexRowError('batch', 'a batch has only installId and rows');
  if (typeof batch.installId !== 'string' || !NEX_ID_PATTERN.test(batch.installId)) throw new NexRowError('installId', 'installId is not a random id');
  if (batch.rows.length > NEX_MAX_BATCH) throw new NexRowError('rows', `at most ${NEX_MAX_BATCH} rows at a time`);
  const rows = batch.rows.map(encodeNexRow);
  if (new Set(rows.map((r) => r.rowId)).size !== rows.length) throw new NexRowError('rowId', 'a row id is in the batch twice');
  if (new Set(rows.map(nexGroupKey)).size !== rows.length) throw new NexRowError('rows', 'a group is in the batch twice');
  // One batch is one ISO week (review N1): weeks are never merged into one install id.
  if (new Set(rows.map((r) => r.week)).size > 1) throw new NexRowError('week', 'a batch is one week');
  return { installId: batch.installId, rows };
}

/* ------------------------------------------------------------------ */
/* From runs to weekly totals (on this computer)                        */
/* ------------------------------------------------------------------ */

/**
 * One finished run, as this computer keeps it until its week is sent. Never
 * sent itself: only `aggregateNexWeek`'s totals leave. `model` here is what
 * the Gateway said served it; it is mapped to the catalogue or `other` when
 * the week is totalled.
 */
export interface NexRunSample {
  /** Kept so an Undo before the week goes can change the outcome. Never sent. */
  runId: string;
  week: string;
  jobType: NexJobType;
  model: string;
  outcome: NexOutcome;
  costMicroUsd: number;
  tokens: number;
  durationMs: number;
}

/** The nearest-rank percentile of a list sorted ascending. */
function pct(sorted: number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0;
}

/** A group of fewer runs than this is folded into its week's `other` group, or not sent. */
export const NEX_MIN_GROUP_RUNS = 5;

/** A week's samples as rows: one per (week, kind, model, outcome), every number bucketed. */
export function aggregateNexWeek(samples: readonly NexRunSample[], catalogue: ReadonlySet<string>, newId: () => string): NexWeekRow[] {
  const groups = new Map<string, NexRunSample[]>();
  for (const s of samples) {
    const model = nexModel(s.model, catalogue);
    const key = nexGroupKey({ week: s.week, jobType: s.jobType, model, outcome: s.outcome });
    const g = groups.get(key) ?? [];
    g.push({ ...s, model });
    groups.set(key, g);
  }
  /*
   * Small groups (review, 2026-12-15): a group of fewer than NEX_MIN_GROUP_RUNS
   * runs goes into its week's `other` group (job type other, model other) for
   * its outcome. An `other` group that is still that small is not sent.
   */
  const merged = new Map<string, NexRunSample[]>();
  for (const g of groups.values()) {
    const big = g.length >= NEX_MIN_GROUP_RUNS;
    const into = big ? g : g.map((s) => ({ ...s, jobType: 'other' as const, model: NEX_OTHER_MODEL }));
    const key = nexGroupKey(into[0]!);
    merged.set(key, [...(merged.get(key) ?? []), ...into]);
  }
  const rows: NexWeekRow[] = [];
  for (const g of merged.values()) {
    if (g.length < NEX_MIN_GROUP_RUNS) continue;
    const first = g[0]!;
    const sorted = (f: (s: NexRunSample) => number): number[] => g.map(f).sort((a, b) => a - b);
    const cost = sorted((s) => s.costMicroUsd);
    const tokens = sorted((s) => s.tokens);
    const secs = sorted((s) => Math.round(s.durationMs / 1000));
    rows.push(
      encodeNexRow({
        v: NEX_ROW_VERSION,
        rowId: newId(),
        week: first.week,
        jobType: first.jobType,
        model: first.model,
        outcome: first.outcome,
        runs: g.length,
        costP50: pct(cost, 0.5),
        costP90: pct(cost, 0.9),
        tokensP50: pct(tokens, 0.5),
        tokensP90: pct(tokens, 0.9),
        secondsP50: pct(secs, 0.5),
        secondsP90: pct(secs, 0.9),
      } satisfies NexWeekRow),
    );
  }
  return rows.sort((a, b) => nexGroupKey(a).localeCompare(nexGroupKey(b)));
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
  row: NexWeekRow;
  /** When it was sent: kept here, never sent. */
  sentAt: string;
}

/** Settings › Memory › Help make Lobstack cheaper. */
export interface NexShareView {
  on: boolean;
  /** Signed in to Lobstack: there is somewhere to send it. */
  signedIn: boolean;
  /** Runs counted and not yet sent (this week's, and any ended week's waiting for its send). */
  waiting: number;
  /** Exactly the rows that went, newest first, from this computer's own copy. */
  shared: NexSharedRow[];
  lastSentAt: string | null;
  /** When the next weekly send is due, if anything is waiting. */
  nextSendAt: string | null;
}

/** "about $0.005": a bucketed cost, as the list shows it. */
export function nexCostWords(micro: number): string {
  const usd = micro / 1_000_000;
  if (usd === 0) return '$0';
  if (usd < 1) return `about $${usd.toPrecision(1)}`;
  return `about $${usd.toLocaleString('en-US', { maximumSignificantDigits: 1 })}`;
}
