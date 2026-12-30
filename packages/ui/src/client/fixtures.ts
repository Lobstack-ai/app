import { laidFixture, type LaidWorld } from './fixtures/laid.js';
import { undoFixture } from './fixtures/undo.js';
import { demoModels } from './fixtures/models.js';
import { demoCode, demoRepos } from './fixtures/codeEdit.js';
import { demoWeb } from './fixtures/web.js';
import { demoFiles, setDemoAccess } from './fixtures/computerFiles.js';
import { demoSpaceHolds, demoSpaces, demoSpaceThread } from './fixtures/spaces.js';
import { savedLogins } from './fixtures/logins.js';
import { demoComputer, demoPrivacy } from './fixtures/computer.js';
import { demoSettings, prints } from './fixtures/settings.js';
import { demoPrint } from './fixtures/printing.js';
import { demoLetters, demoMail, demoMailDecided } from './fixtures/ownMail.js';
import { demoNotes } from './fixtures/meetingNotes.js';
import { noPlans } from './fixtures/models.js';
import { demoFirstRun, firstRunParam } from './fixtures/firstRun.js';
import { samplePin } from './fixtures/computer.js';
import { demoShown, demoShownDecided } from './fixtures/shown.js';
import { demoCalendar, demoCalendarAsks } from './fixtures/ownCalendar.js';
import { fixtureBranches, fixtureFile, fixtureGrep, fixtureTree } from './fixtures/code.js';
import { canvasFixture } from './fixtures/canvas.js';
import { fixtureReplay, fixtureSkillDiff, fixtureSkillVersions } from './fixtures/replay.js';
import { teamSceneParam, type TeamScene } from './fixtures/team-scene.js';
import { fixtureGrants } from './fixtures/autonomy.js';
import { engineModel, playsFor, type Alarm, type SpeechView, type TeamPlay } from '@harness/core';
import { fixtureOutsideAccess, fixtureOutsideConsents, fixtureOutsideKeys, fixtureRuntimeSetup, OUTSIDE_AGENT_MODELS } from './fixtures/outsideAgents.js';
import { MORE_CATALOG } from './fixtures/catalog.js';
import {
  LOCAL_FILE_APPROVALS,
  LOCAL_FILE_MESSAGES,
  LOCAL_FILE_RUNS,
  LOCAL_FILE_STEPS,
  LOCAL_FILE_THREADS,
  LOCAL_FILE_TOOL_CALLS,
  fixtureFolderGrants,
} from './fixtures/localFiles.js';
import { allowLoginAgent, LOGIN_APPROVALS, LOGIN_MESSAGES, LOGIN_RUNS, LOGIN_STEPS, LOGIN_THREADS, LOGIN_TOOL_CALLS } from './fixtures/logins.js';
import { CREDENTIAL_APPROVALS, CREDENTIAL_MESSAGES, CREDENTIAL_RUNS, CREDENTIAL_STEPS, CREDENTIAL_THREADS, CREDENTIAL_TOOL_CALLS } from './fixtures/credentials.js';
import { SETUP_APPROVALS, SETUP_CONTINUES, SETUP_MESSAGES, SETUP_RUNS, SETUP_SIGNIN_KIND, SETUP_STEPS, SETUP_THREADS, SETUP_TOOL_CALLS } from './fixtures/setup.js';
import { fixtureAgentPerformance, fixtureWorkspacePerformance } from './fixtures/metrics.js';
import { seedDepartments } from './fixtures/departments.js';
import { flyInvoiceRequested, seedFlyInvoice } from './fixtures/flyInvoice.js';
import { budgetArtifacts, seedConversationDesign, seedPaidReceipt, seedReceipts } from './fixtures/receipts.js';
import { seedAgentReceipts } from './fixtures/agentReceipts.js';
import { nexShareFixture, nexShareView } from './fixtures/nexShare.js';
import { HOUSEHOLD_WORKSPACE, householdRequested, seedHousehold } from './fixtures/household.js';
import { DESIGN_EDITS, DESIGN_FIXTURE_ARTIFACTS } from './fixtures/canvas-design.js';
import { AUTO_CHANNELS, AUTO_ROUTINES, bindFixtureJobs, bindFixtureRoutines } from './fixtures/canvas-auto.js';
import type {
  AccountView,
  CloudComputer,
  CloudView,
  DeviceView,
  Approval,
  Artifact,
  Attachment,
  BaselineReason,
  Bootstrap,
  Bot,
  BotPresence,
  ByokVendorId,
  Channel,
  Connector,
  ConnectorCatalogEntry,
  EventName,
  EventPayloads,
  LibraryEntry,
  Message,
  MethodName,
  MethodParams,
  PhoneRelayView,
  MethodResults,
  ProviderResult,
  ProviderView,
  Repo,
  Routine,
  Run,
  Skill,
  Step,
  Thread,
  ThreadView,
  Trigger,
  TriggerEvent,
  ToolCall,
  Workspace,
  ReceiptShareView,
  SharedMembers,
  SharingView,
} from '@harness/core';
import {
  irreversibleFor,
  type FileLevel,
  folderToAllow,
  botTemplate,
  templateAvatar,
  DIGEST_CRON,
  DIGEST_TOOLS,
  digestInstruction,
  digestName,
  freeChannelName,
  teamTemplate,
  channelOverview as buildChannelOverview,
  latestToolStep,
  RELAY_PAIRING_TTL_MS,
  EMPTY_SHARING,
  TRIGGER_CATALOG_INFO,
  PROTOCOL_VERSION,
  TableError,
  buildRunTimeline,
  teamPartsOf,
  coerceCells,
  csvToRows,
  inLedger,
  summarizeLedger,
  tableToCsv,
  type DataTable,
  type LedgerRun,
  type TableAccess,
  type TableRow,
  groupVersions,
  parseSkillFile,
  redactForReport,
  skillLibrary,
  starterSkill,
  type ReportPayload,
  memoryLines,
  buildMemoryExport,
  type MemoryEvent,
  type MemoryItem,
  type Job,
  unifiedDiff,
  type ArtifactDetail,
  type FeedbackEvent,
  type TasteProposal,
  type Improvement,
  type EvidenceLink,
  type ComputerAction,
  BASE_SEPOLIA,
  MONAD_TESTNET,
  cleanSpendingRules,
  spentSoFar,
  type BotWalletView,
  type ChainPayment,
  addDays,
  buildScorecard,
  localDay,
  type BotScoreDay,
  type RunOutcome,
  standingId,
  hardAskOfShapeKey,
  type StandingGrant,
} from '@harness/core';
import { attachmentBytes, primeAttachmentBytes } from '../lib/attachmentUrl.js';
import { VENDORS } from '../lib/provider.js';
import {
  CHANNEL_TEAM_DEFAULTS,
  acceptedOffer,
  declinedOffer,
  offerAsk,
  DEFAULT_SHELL_NETWORK_ALLOW,
  MODEL_CATALOG,
  isFollowUp,
  pickByRules,
  composeMemorySections,
  fitMemory,
  addBriefItem,
  briefText,
  personBrief,
  starterBrief,
  removeBriefItems,
  type ChannelBrief,
  HIT_CLOSE,
  HIT_OPEN,
} from '@harness/core';
import productConfig from '../../../../product.config.json';
import {
  RequestError,
  type ConnectionStatus,
  type Transport,
  type Unsubscribe,
} from './transport.js';

/* The pretend terminal (see 'terminal.*' in the transport). */
const FIXTURE_TERMS = new Map<string, { info: { terminalId: string; title: string; cwd: string; shell: string; botId: string | null; threadId: string | null; createdAt: string; exited: boolean; exitCode: number | null }; screen: string; line: string; prompt: string }>();
const FIXTURE_ANSWERS: Record<string, string> = {
  ls: '\r\n    Directory: api-gateway\r\n\r\nMode   Name\r\n----   ----\r\nd----  src\r\nd----  test\r\n-a---  package.json\r\n-a---  pnpm-lock.yaml\r\n\r\n',
  'git status': 'On branch lob/th_fastify5\r\nChanges not staged for commit:\r\n\t\x1b[31mmodified:   package.json\x1b[0m\r\n\r\n',
  'node -v': 'v22.11.0\r\n',
};
const FIXTURE_BOT_FEED = [
  {
    id: 'bsh_fx1', botId: 'bot_repo', botName: 'Repo Watcher', threadId: 'th_fastify', command: 'pnpm -F api-gateway install', cwd: 'C:\\Users\\you\\Lobstack\\work\\bot_repo\\api-gateway',
    startedAt: '2026-10-02T03:40:00.000Z',
    output: 'Lockfile is up to date, resolution step is skipped\nPackages: +3 -3\n+++---\nProgress: resolved 412, reused 409, downloaded 3, added 3, done\n\ndependencies:\n- fastify 4.28.1\n+ fastify 5.2.0\n\nDone in 4.1s\n',
    exitCode: 0, timedOut: false, done: true,
  },
  {
    id: 'bsh_fx2', botId: 'bot_repo', botName: 'Repo Watcher', threadId: 'th_fastify', command: 'pnpm -F api-gateway vitest run --reporter dot', cwd: 'C:\\Users\\you\\Lobstack\\work\\bot_repo\\api-gateway',
    startedAt: '2026-10-02T03:40:06.000Z',
    output: '\n RUN  v2.1.8 api-gateway\n\n··········································\n··········································x··\n\n FAIL  test/auth/session.test.ts > refresh > reply.code() replaces reply.status()\n',
    exitCode: null, timedOut: false, done: false,
  },
];


/**
 * An in-memory daemon, good enough to build the whole UI against.
 *
 * It implements the same `Transport` the WebSocket client does, so nothing
 * above this file knows which one it is talking to. The data is deliberately
 * specific -- a real dependency bump, a real unified diff, real tool names --
 * because a UI reviewed against lorem ipsum is a UI reviewed against nothing.
 *
 * Enabled with `?fixtures=1`.
 */

const now = Date.now();
const iso = (msAgo: number): string => new Date(now - msAgo).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/* ------------------------------------------------------------------ */
/* Workspace, bots, channels                                           */
/* ------------------------------------------------------------------ */

const workspace: Workspace = {
  id: 'ws_northwind',
  name: 'Northwind',
  knowledgeMd: [
    '# House facts',
    '',
    '- Northwind builds billing software for small logistics firms; about 300 customers.',
    '- The production API is `api-gateway`, deployed from `main` on merge.',
    '- Staging is rebuilt nightly at 02:00 UTC; it is safe to break.',
    '- Customer-facing wording goes through Priya before it ships.',
    '- We are on Postgres 16. Migrations are forward-only.',
    '- Never open a pull request straight against `main` -- branch, then PR.',
  ].join('\n'),
  memoryBudgetChars: 24_000,
  logo: null,
  billTo: 'Acme',
  labsPayments: true,
  /*
   * `?routing=demo`: workspace routing limits every agent starts from, so the
   * agent's own settings show what it inherits. Off by default, so every other
   * fixture view stays as it was.
   */
  ...(new URLSearchParams(globalThis.location?.search ?? '').get('routing') === 'demo'
    ? {
        modelRouting: {
          companies: ['anthropic', 'openai', 'google'],
          fallback: ['claude-sonnet-5', 'gpt-5.4'],
          maxCallUsd: 0.25,
        },
      }
    : {}),
  createdAt: iso(120 * DAY),
  updatedAt: iso(3 * DAY),
};

const bots: Bot[] = [
  {
    id: 'bot_repo',
    workspaceId: workspace.id,
    name: 'Repo Watcher',
    role: 'Watches pull requests on api-gateway and flags anything risky',
    systemPrompt: [
      'You watch the northwind/api-gateway repository.',
      '',
      'When asked about a change, read the code before you form a view. Quote the',
      'lines you are relying on. If a dependency bump has breaking changes, list',
      'them against our actual usage rather than against the changelog in general.',
      'Open a branch and a pull request; never push to main.',
    ].join('\n'),
    profileMd: [
      '## What I have learned here',
      '',
      '- The team wants the CHANGELOG entry in the same PR as the change.',
      '- `pnpm -F api-gateway test` is the only suite that matters pre-merge.',
      '- Dan prefers one PR per dependency, not a batched bump.',
    ].join('\n'),
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna', heavy: 'claude-opus-5' },
    connectorIds: ['con_github', 'con_fs'],
    skillIds: ['skl_dep_bump', 'skl_release_notes'],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 40,
    // Bound, so the thread's repository chip, Changes and the Code tab all
    // have the same api-gateway to show.
    repoId: 'repo_gateway',
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: iso(96 * DAY),
    updatedAt: iso(2 * DAY),
  },
  {
    id: 'bot_triage',
    workspaceId: workspace.id,
    name: 'Inbox Triage',
    role: 'Reads support@ and files what matters, answers what it can',
    systemPrompt: [
      'You read the shared support inbox.',
      '',
      'Classify each thread as bug, billing, question or noise. File bugs in',
      'Linear with a reproduction. Answer questions you can answer from the docs,',
      'in the customer voice guide. Escalate anything about a refund or an outage',
      'to a human instead of replying.',
    ].join('\n'),
    profileMd: [
      '## What I have learned here',
      '',
      '- "Cannot log in" is almost always the SSO clock-skew issue; ask for the',
      '  browser timezone first.',
      '- Do not reply to anything from a `@northwind.com` address -- that is us.',
    ].join('\n'),
    modelPolicy: { primary: 'gpt-5.4', light: 'gpt-5.6-luna' },
    connectorIds: ['con_gmail'],
    skillIds: ['skl_handover'],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 25,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: iso(88 * DAY),
    updatedAt: iso(6 * HOUR),
  },
  {
    id: 'bot_ledger',
    workspaceId: workspace.id,
    name: 'Ledger',
    role: 'Reconciles Stripe payouts against the books each morning',
    systemPrompt: [
      'You reconcile Stripe payouts against the finance ledger.',
      '',
      'Work from the payout report, not from individual charges. Report the',
      'difference in cents, not as a percentage. Never write to the ledger',
      'without showing the entry you intend to make first.',
    ].join('\n'),
    profileMd: [
      '## What I have learned here',
      '',
      '- Payouts land on Tuesdays; a Monday run has nothing to reconcile.',
      '- Refunds older than 90 days are booked against the prior period.',
    ].join('\n'),
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gemini-3.7-flash' },
    connectorIds: ['con_stripe', 'con_slack'],
    skillIds: [],
    approvalPolicy: 'ask_always',
    // Clearer permissions: a few rules and one tool turned off, so the
    // Approvals list, the connector tools and the Permissions page have
    // something to show.
    approvalRules: [
      { id: 'rule_fx_post', kind: 'mcp', server: 'slack', tool: 'post_message', when: { channel: 'finance' }, decision: 'allow' },
      { id: 'rule_fx_refund', kind: 'mcp', server: 'stripe-hosted', tool: 'create_refund', decision: 'ask', source: 'tools' },
      { id: 'rule_fx_reads', kind: 'mcp', server: 'stripe-hosted', tool: 'list_*', decision: 'allow' },
      { id: 'rule_fx_files', kind: 'write', server: null, tool: null, when: { path: { prefix: 'reports', outside: true } }, decision: 'deny' },
    ],
    toolsOff: ['stripe-hosted/create_payment_link'],
    budgetUsd: fixtureLedgerBudget(),
    repoId: null,
    billTo: null,
    // Made from the Ledger template, so it wears the eyeshade (core LOB_JOBS).
    avatar: 'stock:eyeshade',
    archived: false,
    createdAt: iso(40 * DAY),
    updatedAt: iso(9 * DAY),
  },
];

/*
 * `?agents=outside`: three agents that run on outside agent programs -- Claude
 * Code, Codex and Hermes, on the person's own plans -- for the phone's
 * Agents screen (its "Outside agents" list) and its screenshots.
 */
if (new URLSearchParams(globalThis.location?.search ?? '').get('agents') === 'outside') {
  const base = bots[0]!;
  const outside = (id: string, name: string, runtime: string, role: string): Bot => ({
    ...base,
    id,
    name,
    role,
    systemPrompt: '',
    profileMd: '',
    runtime,
    connectorIds: [],
    skillIds: [],
    budgetUsd: 0,
    repoId: null,
    createdAt: iso(5 * DAY),
    updatedAt: iso(5 * DAY),
  });
  bots.push(
    outside('bot_out_claude', 'Claude Code', 'acp:claude-code', 'Anthropic’s coding agent'),
    outside('bot_out_codex', 'Codex', 'acp:codex', 'OpenAI’s coding agent'),
    outside('bot_out_hermes', 'Hermes', 'acp:hermes', 'Nous Research’s open agent'),
  );
}

/**
 * #ops's shared brief (agent channels, step 3): what the person pinned, what
 * the agents noted -- two of them in the month-end check (run_tm_lead's
 * update_brief steps) -- and what the team is waiting on.
 */
const asked = (what: string): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).has(what);
/** Lobstack's voice. `?voice` has it here already; there is no sound in the demo, so the computer's own voice does the talking. */
const fixtureSpeech: SpeechView = {
  voice: { state: asked('voice') ? 'ready' : 'missing', size: 74_897_818, received: 0, problem: null },
  ears: { state: 'ready', size: 66_328_149, received: 0, problem: null },
};
/** One an agent set, and with `?ring` one that is going off. */
const fixtureAlarms: Alarm[] = [
  { id: 'alm_call', label: 'Call Harbor Cloud about the invoice', at: iso(-55 * MIN), repeat: 'once', timezone: 'America/Chicago', botId: 'bot_ledger', threadId: 'th_ops_relay', then: null, state: 'set', seen: false, createdAt: iso(20 * MIN) },
  ...(asked('ring') ? [{ id: 'alm_ring', label: 'Stand-up with the team', at: iso(0), repeat: 'weekdays' as const, timezone: 'America/Chicago', botId: 'bot_triage', threadId: 'th_ops_relay', then: null, state: 'rang' as const, seen: false, createdAt: iso(20 * MIN) }] : []),
];

const OPS_PLAYS: TeamPlay[] = [
  {
    id: 'month-end-close',
    name: 'Month-End Close',
    line: 'The month matched, checked and written up',
    about: 'Which month?',
    capUsd: 5,
    steps: [
      { botId: 'bot_triage', part: 'Pull every invoice and receipt for the month', ask: false, check: false },
      { botId: 'bot_ledger', part: 'Match them against the bank and list what doesn’t fit', ask: false, check: false },
      { botId: 'bot_sales', part: 'Check every match and every total against the source', ask: false, check: true },
      { botId: 'bot_ledger', part: 'Write the one-page close, with the open items', ask: false, check: false },
      { botId: 'bot_ledger', part: 'Send the close to the owners', ask: true, check: false },
    ],
  },
  {
    id: 'refund-review',
    name: 'Refund Review',
    line: 'Each refund looked into, with a yes or no to give',
    about: 'Which refunds?',
    capUsd: null,
    steps: [
      { botId: 'bot_triage', part: 'Read each request and what the customer was told', ask: false, check: false },
      { botId: 'bot_ledger', part: 'Say what each one costs and whether the rules allow it', ask: false, check: false },
      { botId: 'bot_triage', part: 'Check each answer against the refund rules', ask: false, check: true },
    ],
  },
];

const OPS_BRIEF: ChannelBrief = {
  facts: [
    { id: 'brf_ops_f1', text: 'Invoices go out on the 1st; payment is due in 30 days.', by: 'person', at: iso(30 * DAY), messageId: null },
    { id: 'brf_ops_f2', text: 'Payouts run every Friday at 10:00 from Stripe.', by: 'person', at: iso(30 * DAY), messageId: null },
    { id: 'brf_ops_f3', text: 'Billing questions arrive at support@; Inbox Triage answers the simple ones.', by: 'bot_triage', at: iso(9 * DAY), messageId: null },
    { id: 'brf_ops_f4', text: 'The payout export runs nightly at 02:00 and is paused during deploys.', by: 'bot_ledger', at: iso(39 * MIN), messageId: null },
  ],
  decisions: [
    { id: 'brf_ops_d1', text: 'Anything more than three weeks late gets a friendly reminder before anyone calls.', by: 'person', at: iso(12 * DAY), messageId: null },
    { id: 'brf_ops_d2', text: 'Invoice copies go out as a Stripe link, not an attachment.', by: 'bot_ledger', at: iso(3 * DAY), messageId: null },
  ],
  questions: [
    { id: 'brf_ops_q1', text: "Re-run Tuesday's skipped payout export now, or catch it up in Friday's?", by: 'bot_ledger', at: iso(39 * MIN), messageId: null },
    { id: 'brf_ops_q2', text: 'Can Kettle & Co move the INV-2310 due date to 31 Oct?', by: 'bot_triage', at: iso(38 * MIN), messageId: null },
  ],
  updatedAt: iso(38 * MIN),
};

const channels: Channel[] = [
  {
    id: 'ch_dm_repo',
    workspaceId: workspace.id,
    kind: 'dm',
    name: 'Repo Watcher',
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds: ['bot_repo'],
    archived: false,
    createdAt: iso(96 * DAY),
  },
  {
    id: 'ch_dm_triage',
    workspaceId: workspace.id,
    kind: 'dm',
    name: 'Inbox Triage',
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds: ['bot_triage'],
    archived: false,
    createdAt: iso(88 * DAY),
  },
  {
    id: 'ch_dm_ledger',
    workspaceId: workspace.id,
    kind: 'dm',
    name: 'Ledger',
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds: ['bot_ledger'],
    archived: false,
    createdAt: iso(40 * DAY),
  },
  {
    id: 'ch_eng',
    workspaceId: workspace.id,
    kind: 'channel',
    name: '#eng',
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds: ['bot_repo', 'bot_triage'],
    archived: false,
    createdAt: iso(80 * DAY),
  },
  {
    id: 'ch_ops',
    workspaceId: workspace.id,
    kind: 'channel',
    name: '#ops',
    ...CHANNEL_TEAM_DEFAULTS,
    purpose: 'Keep the money side of Northwind running: invoices, payouts, and what customers ask about them.',
    leadBotId: 'bot_ledger',
    plays: OPS_PLAYS,
    brief: OPS_BRIEF,
    proactive: true,
    /* The daily summary is on (step 10): `rtn_digest_ops`, Ledger's, and yesterday's post is th_ops_digest. */
    digestRoutineId: 'rtn_digest_ops',
    memberBotIds: ['bot_repo', 'bot_triage', 'bot_ledger', 'bot_sales'],
    archived: false,
    createdAt: iso(80 * DAY),
  },
  ...AUTO_CHANNELS,
];

/* ------------------------------------------------------------------ */
/* Threads and messages                                                */
/* ------------------------------------------------------------------ */

const threads: Thread[] = [
  {
    id: 'th_job_audit',
    channelId: 'ch_dm_repo',
    title: 'Audit the other services for Fastify 4 call sites',
    runtimeSessionId: null,
    botId: 'bot_repo',
    status: 'open',
    createdAt: iso(2 * MIN),
    lastActiveAt: iso(1 * MIN),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_fastify',
    channelId: 'ch_dm_repo',
    title: 'Bump Fastify to 5 in api-gateway',
    runtimeSessionId: 'sess_8f31c2',
    botId: 'bot_repo',
    status: 'open',
    createdAt: iso(52 * MIN),
    lastActiveAt: iso(40 * 1000),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_eng_flaky',
    channelId: 'ch_eng',
    title: 'Flaky auth test on CI',
    runtimeSessionId: 'sess_1a77de',
    botId: 'bot_repo',
    status: 'open',
    createdAt: iso(3 * HOUR),
    lastActiveAt: iso(11 * MIN),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_triage_morning',
    channelId: 'ch_dm_triage',
    title: 'Overnight support queue',
    runtimeSessionId: 'sess_b0c412',
    botId: 'bot_triage',
    status: 'open',
    createdAt: iso(6 * HOUR),
    lastActiveAt: iso(4 * MIN),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_ledger_payout',
    channelId: 'ch_dm_ledger',
    title: 'Tuesday payout reconciliation',
    runtimeSessionId: 'sess_44de91',
    botId: 'bot_ledger',
    status: 'open',
    createdAt: iso(26 * HOUR),
    lastActiveAt: iso(25 * HOUR),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_board_pack',
    channelId: 'ch_dm_ledger',
    title: 'Q3 board pack',
    runtimeSessionId: 'sess_77b2e0',
    botId: 'bot_ledger',
    status: 'open',
    createdAt: iso(5 * HOUR),
    lastActiveAt: iso(4 * HOUR),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_ops_relay',
    channelId: 'ch_ops',
    title: 'Supplier invoices: find, then reconcile',
    runtimeSessionId: null,
    botId: 'bot_triage',
    status: 'open',
    createdAt: iso(25 * MIN),
    lastActiveAt: iso(30 * 1000),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_ops_ask',
    channelId: 'ch_dm_ledger',
    title: 'Send the payout summary',
    runtimeSessionId: null,
    botId: 'bot_ledger',
    status: 'open',
    createdAt: iso(12 * MIN),
    lastActiveAt: iso(5 * 1000),
    skillHintDismissedAt: null,
  },
  {
    id: 'th_ops_deploy',
    channelId: 'ch_ops',
    title: 'Who is deploying this afternoon?',
    runtimeSessionId: null,
    botId: 'bot_repo',
    status: 'open',
    createdAt: iso(2 * DAY),
    lastActiveAt: iso(2 * DAY),
    skillHintDismissedAt: null,
  },
  /* The channel picks who answers (agent channels, step 1): nobody named, each message went to whose job it is. */
  {
    id: 'th_ops_pick',
    channelId: 'ch_ops',
    title: 'Unpaid invoices from September',
    runtimeSessionId: null,
    botId: 'bot_repo',
    status: 'open',
    createdAt: iso(10 * MIN),
    lastActiveAt: iso(90 * 1000),
    skillHintDismissedAt: null,
  },
  /* A lead and one combined answer (agent channels, step 2): Ledger led, the parts are folded under its reply. */
  {
    id: 'th_ops_team',
    channelId: 'ch_ops',
    title: 'Month-end check',
    runtimeSessionId: null,
    botId: 'bot_ledger',
    status: 'open',
    createdAt: iso(40 * MIN),
    lastActiveAt: iso(31 * MIN),
    skillHintDismissedAt: null,
  },
  /* The shared brief (agent channels, step 3): Inbox Triage is noting an open question for the team as it works. */
  {
    id: 'th_ops_brief',
    channelId: 'ch_ops',
    title: 'Kettle & Co want a later due date',
    runtimeSessionId: null,
    botId: 'bot_triage',
    status: 'open',
    createdAt: iso(2 * MIN),
    lastActiveAt: iso(10 * 1000),
    skillHintDismissedAt: null,
  },
  /* Agents that speak up (agent channels, step 5): Ledger answered, Pipeline (bot_sales, fixtures/departments.ts) offers the next step. */
  {
    id: 'th_ops_offer',
    channelId: 'ch_ops',
    title: 'Who is late paying?',
    runtimeSessionId: null,
    botId: 'bot_ledger',
    status: 'open',
    createdAt: iso(6 * MIN),
    lastActiveAt: iso(3 * MIN),
    skillHintDismissedAt: null,
  },
  /* The daily summary (agent channels, step 10): this morning's, posted by Ledger on schedule. */
  {
    id: 'th_ops_digest',
    channelId: 'ch_ops',
    title: 'Daily summary for #ops',
    runtimeSessionId: null,
    botId: 'bot_ledger',
    status: 'open',
    createdAt: iso(50 * MIN),
    lastActiveAt: iso(49 * MIN),
    skillHintDismissedAt: null,
  },
  /* Waiting on you, with choices (review fix): Inbox Triage asked on a card; answer it from the home or the tray. */
  {
    id: 'th_ops_choice',
    channelId: 'ch_ops',
    title: 'Ferris Bakery wants paper invoices',
    runtimeSessionId: null,
    botId: 'bot_triage',
    status: 'open',
    createdAt: iso(30 * MIN),
    lastActiveAt: iso(28 * MIN),
    skillHintDismissedAt: null,
  },
  /* The same, still going: one part back, one still working, the lead waiting on it. */
  {
    id: 'th_ops_team_live',
    channelId: 'ch_ops',
    title: 'Is everything ready for payday?',
    runtimeSessionId: null,
    botId: 'bot_ledger',
    status: 'open',
    createdAt: iso(4 * MIN),
    lastActiveAt: iso(20 * 1000),
    skillHintDismissedAt: null,
  },
];

const DIFF = [
  '--- a/services/api-gateway/package.json',
  '+++ b/services/api-gateway/package.json',
  '@@ -12,10 +12,10 @@',
  '   "dependencies": {',
  '     "@fastify/helmet": "^12.0.1",',
  '-    "@fastify/cors": "^9.0.1",',
  '-    "fastify": "^4.28.1",',
  '-    "fastify-plugin": "^4.5.1",',
  '+    "@fastify/cors": "^10.0.1",',
  '+    "fastify": "^5.2.1",',
  '+    "fastify-plugin": "^5.0.1",',
  '     "pino": "^9.5.0",',
  '     "zod": "^3.24.1"',
  '   },',
  '--- a/services/api-gateway/src/server.ts',
  '+++ b/services/api-gateway/src/server.ts',
  '@@ -28,7 +28,7 @@ export async function build(opts: Options) {',
  '   app.setErrorHandler((err, _req, reply) => {',
  '     req.log.error({ err }, "unhandled");',
  '-    reply.status(err.statusCode ?? 500).send({ error: err.message });',
  '+    reply.code(err.statusCode ?? 500).send({ error: err.message });',
  '   });',
  ' ',
  '   return app;',
].join('\n');

const OFFER_LINE = 'I can draft follow-ups to the two late customers. Want me to?';

const messages: Message[] = [
  /* The daily summary: the scheduler's notice, then Ledger's post. */
  {
    id: 'msg_dg_s1',
    threadId: 'th_ops_digest',
    authorKind: 'system',
    authorId: 'system',
    bodyMd: '**Schedule: Daily summary for #ops**\n\n_Started on schedule._',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 1,
    createdAt: iso(50 * MIN),
  },
  {
    id: 'msg_dg_b1',
    threadId: 'th_ops_digest',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: [
      '**Done**',
      '- Friendly reminders went to Northside Florist (INV-2298) and Kettle & Co (INV-2310).',
      '- Tuesday’s payout matched the bank to the cent.',
      '',
      '**Stuck**',
      '- Kettle & Co want a later due date. Waiting on you for a yes or no.',
      '- Repo Watcher’s export re-run needs your OK.',
      '',
      '**Next**',
      '- The month-end check on Friday.',
      '- If Northside hasn’t paid by Thursday, a second reminder.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_dg_s1',
    triggerDepth: 1,
    createdAt: iso(49 * MIN),
  },
  /* Agents that speak up: the person's question, Ledger's answer, Pipeline's offer. */
  {
    id: 'msg_of_h1',
    threadId: 'th_ops_offer',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Which customers are late paying their invoices?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(5 * MIN),
    route: { intent: 'chat', confidence: 1, source: 'default', reason: 'A conversation', botId: 'bot_ledger', picked: { botId: 'bot_ledger', source: 'rules', why: 'Mentions invoice' } },
  },
  {
    id: 'msg_of_b1',
    threadId: 'th_ops_offer',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: [
      'Two customers are past the due date:',
      '',
      '| Invoice | Customer | Amount | Due |',
      '|---|---|---|---|',
      '| INV-2298 | Northside Florist | $840 | 6 Oct |',
      '| INV-2310 | Kettle & Co | $1,700 | 14 Oct |',
      '',
      'Northside is three weeks late, so by the team’s rule it gets a friendly reminder first.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_of_h1',
    triggerDepth: 1,
    createdAt: iso(4 * MIN),
  },
  {
    id: 'msg_of_b2',
    threadId: 'th_ops_offer',
    authorKind: 'bot',
    authorId: 'bot_sales',
    bodyMd: OFFER_LINE,
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_of_h1',
    triggerDepth: 1,
    createdAt: iso(3 * MIN),
    ask: offerAsk(OFFER_LINE),
  },
  {
    id: 'msg_ch_h1',
    threadId: 'th_ops_choice',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Ferris Bakery emailed about their invoices. Can you sort it out?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(30 * MIN),
  },
  {
    id: 'msg_ch_b1',
    threadId: 'th_ops_choice',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: 'Ferris Bakery would like their invoices on paper from next month; they find the emailed ones get lost.\n\nHow should they get invoices from now on?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_ch_h1',
    triggerDepth: 1,
    createdAt: iso(28 * MIN),
    ask: { question: 'How should they get invoices from now on?', choices: ['Paper, by post', 'Email, as now', 'Both'] },
  },
  /* An agent asking a question with choices (ask_human): its reply, with the answers as buttons. */
  {
    id: 'msg_ask_h1',
    threadId: 'th_ops_ask',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Send this week’s payout summary to the team.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(11 * MIN),
  },
  {
    id: 'msg_ask_b1',
    threadId: 'th_ops_ask',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: 'The summary is ready: 14 payouts, $38,420 in total, all matched to invoices.\n\nWhere should it go?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_ask_h1',
    triggerDepth: 1,
    createdAt: iso(10 * MIN),
    ask: { question: 'Where should it go?', choices: ['Email it to the finance team', 'Post it in #ops', 'Save it as a document'] },
  },
  /* A relay (server relay.ts): two agents named in one message, taking turns. */
  {
    id: 'msg_rl_h1',
    threadId: 'th_ops_relay',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: "Pull every supplier invoice that came in this week, then reconcile them against this week's payouts.",
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(20 * MIN),
    relay: {
      state: 'running',
      plannedBy: 'model',
      why: 'Ledger needs the invoices Inbox Triage finds.',
      startedBy: null,
      steps: [
        { botId: 'bot_triage', part: 'Pull every supplier invoice that came in this week', status: 'done', runId: 'run_rl1', messageId: 'msg_rl_b1' },
        { botId: 'bot_ledger', part: "Reconcile those invoices against this week's payouts", status: 'working', runId: 'run_rl2', messageId: 'msg_rl_b2' },
      ],
    },
  },
  {
    id: 'msg_rl_b1',
    threadId: 'th_ops_relay',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: [
      'Seven supplier invoices arrived this week. All are in the shared folder.',
      '',
      '| Supplier | Invoice | Amount | Due |',
      '|---|---|---|---|',
      '| Acme Freight | BF-20931 | $4,120.00 | Nov 2 |',
      '| Northwind Paper | NP-8812 | $612.40 | Nov 5 |',
      '| Harbor Cloud | HC-1107 | $2,300.00 | Nov 1 |',
      '| Atlas Courier | AC-5521 | $188.75 | Oct 30 |',
      '| Meridian Print | MP-0447 | $940.00 | Nov 8 |',
      '| Copperline IT | CI-3318 | $1,575.00 | Nov 4 |',
      '| Sable Office | SO-2290 | $327.10 | Nov 6 |',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_rl_h1',
    triggerDepth: 1,
    createdAt: iso(19 * MIN),
  },
  {
    id: 'msg_rl_b2',
    threadId: 'th_ops_relay',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: '',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_rl_h1',
    triggerDepth: 1,
    createdAt: iso(15 * MIN),
  },
  {
    id: 'msg_rl_h2',
    threadId: 'th_ops_relay',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: "Check the payout export script still runs on main, then re-run Friday's close with it.",
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(90 * 1000),
    relay: {
      state: 'held',
      plannedBy: 'order',
      why: null,
      startedBy: null,
      steps: [
        {
          botId: 'bot_repo',
          part: 'Check the payout export script still runs on main',
          status: 'failed',
          runId: 'run_rl3',
          messageId: 'msg_rl_b3',
          error: 'Execution failed: the connector timed out after 600s.',
        },
        { botId: 'bot_ledger', part: "Re-run Friday's close with it", status: 'waiting', runId: null, messageId: null },
      ],
    },
  },
  {
    id: 'msg_rl_b3',
    threadId: 'th_ops_relay',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd: '_Could not finish: the connector timed out after 600s._',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_rl_h2',
    triggerDepth: 1,
    createdAt: iso(60 * 1000),
  },
  {
    id: 'msg_job_card',
    threadId: 'th_fastify',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd: 'Delegated to Repo Watcher: Audit the other services for Fastify 4 call sites',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(30 * 1000),
    jobId: 'job_audit',
  },
  {
    id: 'msg_1',
    threadId: 'th_fastify',
    authorKind: 'human',
    authorId: 'user',
    bodyMd:
      'Dependabot has been nagging about Fastify 5 on api-gateway for a fortnight. Is it actually safe for us? Check what we use, not what the changelog says in general.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(52 * MIN),
  },
  {
    id: 'msg_2',
    threadId: 'th_fastify',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd: [
      'Read through it. **Three** things touch us; the rest of the v5 changes are in areas we do not use.',
      '',
      '1. `reply.status()` was removed in favour of `reply.code()`. We call it in *four* places, all in `src/server.ts` and `src/routes/health.ts`.',
      '2. `@fastify/cors` v10 drops the `preflightContinue` option. We set it to `false`, which is now the only behaviour, so the line simply goes away.',
      '3. `fastify-plugin` v5 requires the plugin to declare `fastify: "5.x"`. Our two local plugins declare `4.x` and would refuse to load.',
      '',
      'Nothing here touches the request lifecycle or the serialiser, so the routes themselves are untouched. The `pino` transport config is unchanged in v5.',
      '',
      'What I did not check: the `@fastify/helmet` peer range, because that resolves against v5 fine on npm but we pin it in the lockfile. Worth a `pnpm why` before merge.',
      '',
      'Want me to prepare the branch?',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(48 * MIN),
  },
  {
    id: 'msg_3',
    threadId: 'th_fastify',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Yes please. Branch it, make the four call-site changes, and leave the lockfile alone for now.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(4 * MIN),
  },
  {
    id: 'msg_4',
    threadId: 'th_fastify',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd: [
      'Branch `deps/fastify-5` is cut from `main` at `a3f19c2`.',
      '',
      'I have the edit ready for `package.json` and the first `reply.status()` call site. It changes files in the working tree, so it needs your say-so.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(70 * 1000),
  },
  {
    id: 'msg_eng_1',
    threadId: 'th_eng_flaky',
    authorKind: 'human',
    authorId: 'user',
    bodyMd:
      'The auth suite has failed three times today on CI and passed on retry every time. Can you work out what is racing?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(3 * HOUR),
  },
  {
    id: 'msg_eng_2',
    threadId: 'th_eng_flaky',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd: [
      'Three failures, all in `auth/session.test.ts`, all on the same assertion:',
      '',
      '```',
      'expected session.expiresAt to be within 1000ms of now+3600s',
      '  received: 3601240ms',
      '```',
      '',
      'The test freezes the clock with `vi.setSystemTime` but the token is minted by a helper that reads `Date.now()` *before* the freeze, in a module-level constant. On a loaded runner the gap between import and freeze is wide enough to blow the 1s tolerance.',
      '',
      'I would like to run the suite twenty times locally to confirm the rate before changing anything.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(11 * MIN),
  },
  /*
   * The thing the product is for, in the demo that shows the product.
   *
   * Every fixture thread was one person talking to one bot, which is the
   * shape of every other chat app. A bot asking a colleague in front of the
   * person, and a cap stopping the third hop, are what makes this one
   * different, and neither had a frame anywhere in the demo.
   */
  {
    id: 'msg_eng_attach',
    threadId: 'th_eng_flaky',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Here is the CI run and the timings I pulled off it.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(10 * MIN),
  },
  {
    id: 'msg_eng_3',
    threadId: 'th_eng_flaky',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd:
      'Inbox Triage, has anyone written in about sessions expiring early this week? ' +
      'If the clock skew is real it would show up as people being signed out, not just as a red build.',
    handoffFromBotId: null,
    askedBotId: 'bot_triage',
    refusal: null,
    parentId: 'msg_eng_2',
    triggerDepth: 1,
    createdAt: iso(9 * MIN),
  },
  {
    id: 'msg_eng_4',
    threadId: 'th_eng_flaky',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: [
      'Two, both on Tuesday, both from the same customer and both within a minute of a deploy.',
      '',
      'Neither mentions the clock — they say "logged me out mid-form" — so I had filed them under the deploy itself. If the token is minted against an unfrozen clock that would look exactly like this.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_eng_3',
    triggerDepth: 2,
    createdAt: iso(7 * MIN),
  },
  {
    id: 'msg_eng_5',
    threadId: 'th_eng_flaky',
    authorKind: 'system',
    authorId: 'system',
    bodyMd:
      'This exchange has already been through 4 agent replies without anyone joining in. ' +
      'Say something to carry it on.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: { reason: 'depth', botId: 'bot_repo' },
    parentId: 'msg_eng_4',
    triggerDepth: 4,
    createdAt: iso(6 * MIN),
  },
  {
    id: 'msg_triage_1',
    threadId: 'th_triage_morning',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'What came in overnight?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(6 * HOUR),
  },
  {
    id: 'msg_triage_2',
    threadId: 'th_triage_morning',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: [
      '**Nineteen** threads since 22:00. Filed as:',
      '',
      '- **2 bugs** -- both the CSV export timing out over 50k rows. Filed as `NW-1841`, second one linked as a duplicate.',
      '- **3 billing** -- all seat-count questions, all answered from the pricing page.',
      '- **1 escalation** -- Halvorsen (enterprise) reports SSO failing for their whole tenant since 23:40. I have not replied; that is an outage and it is yours.',
      '- 13 noise (newsletters, one recruiter).',
      '',
      '```chart',
      'type: bar',
      'title: Overnight inbox by category',
      'labels: Noise, Billing, Bugs, Escalation',
      'series: Tonight = 13, 3, 2, 1',
      'series: 7-night average = 11, 4, 1, 0',
      '```',
      '',
      'I am drafting the reply to the CSV reporters now.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(4 * MIN),
  },
  {
    id: 'msg_ledger_1',
    threadId: 'th_ledger_payout',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Reconcile yesterday.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(26 * HOUR),
  },
  {
    id: 'msg_ledger_2',
    threadId: 'th_ledger_payout',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd:
      'I could not finish. The payout report fetch came back `401` -- the Stripe restricted key in the connector no longer has `rak_read` on payouts. Nothing was written to the ledger.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(25 * HOUR),
  },
  {
    id: 'msg_ops_1',
    threadId: 'th_ops_deploy',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Anyone deploying this afternoon? I want to land the gateway bump without stepping on a release.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(2 * DAY),
  },
  {
    id: 'msg_pk_h1',
    threadId: 'th_ops_pick',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Which of the September invoices are still unpaid?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(9 * MIN),
    route: {
      intent: 'chat',
      confidence: 1,
      source: 'default',
      reason: 'A conversation',
      botId: 'bot_ledger',
      picked: { botId: 'bot_ledger', source: 'rules', why: 'Mentions unpaid and invoice' },
    },
  },
  {
    id: 'msg_pk_b1',
    threadId: 'th_ops_pick',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: [
      'Three are still open, $6,840 in all:',
      '',
      '| Invoice | Customer | Amount | Due |',
      '|---|---|---|---|',
      '| INV-2291 | Acme Dental | $3,200 | 30 Sep |',
      '| INV-2304 | Northside Florist | $1,940 | 7 Oct |',
      '| INV-2310 | Kettle & Co | $1,700 | 14 Oct |',
      '',
      'Acme is the only one more than three weeks late.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_pk_h1',
    triggerDepth: 1,
    createdAt: iso(8 * MIN),
  },
  {
    id: 'msg_pk_h2',
    threadId: 'th_ops_pick',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Can someone write to the Acme contact and let them know theirs is overdue? Keep it friendly.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(2 * MIN),
    route: {
      intent: 'chat',
      confidence: 1,
      source: 'default',
      reason: 'A conversation',
      botId: 'bot_triage',
      picked: { botId: 'bot_triage', source: 'model', why: 'Writing to a customer is Inbox Triage’s job' },
    },
  },
  {
    id: 'msg_pk_b2',
    threadId: 'th_ops_pick',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: [
      'Here is a draft to Dana at Acme Dental:',
      '',
      '> Hi Dana, a quick note that invoice INV-2291 for $3,200 was due on 30 September and is still open on our side.',
      '> If it has already gone out, thank you, and please ignore this. If not, could you let me know when to expect it?',
      '',
      'I have not sent it. Say the word and it goes from support@.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_pk_h2',
    triggerDepth: 1,
    createdAt: iso(90 * 1000),
  },
  /* Team run, done: three parts' worth of work, one answer. */
  {
    id: 'msg_tm_h1',
    threadId: 'th_ops_team',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Month-end check: what is still owed, what are customers asking about, and did the payout export run each night?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(40 * MIN),
  },
  {
    id: 'msg_tm_lead',
    threadId: 'th_ops_team',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: [
      'Month end looks mostly in order. Three things need you:',
      '',
      '1. **$6,840 is still owed** on three invoices. Acme Dental (INV-2291, $3,200) is the only one more than three weeks late.',
      '2. **Two customers are waiting on a reply** about invoices: Northside Florist asked for a copy of INV-2304, and Kettle & Co asked to move their due date.',
      '3. **The payout export skipped Tuesday night.** It ran every other night; Tuesday’s payouts went out but were not written to the export.',
      '',
      'Want me to re-run Tuesday’s export and draft the two replies?',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_tm_h1',
    triggerDepth: 1,
    createdAt: iso(39 * MIN),
  },
  {
    id: 'msg_tm_p1',
    threadId: 'th_ops_team',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: [
      'Two open threads about invoices in support@:',
      '',
      '| From | Asking | Waiting since |',
      '|---|---|---|',
      '| Northside Florist | A copy of INV-2304 | Monday |',
      '| Kettle & Co | Move the INV-2310 due date to 31 Oct | Wednesday |',
      '',
      'Nothing else this week mentions billing.',
    ].join('\n'),
    handoffFromBotId: 'bot_ledger',
    askedBotId: null,
    refusal: null,
    parentId: 'msg_tm_lead',
    partOf: 'msg_tm_lead',
    triggerDepth: 2,
    createdAt: iso(38 * MIN),
  },
  {
    id: 'msg_tm_p2',
    threadId: 'th_ops_team',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd: 'The `payout-export` job ran on six of the last seven nights. Tuesday’s run was skipped: the scheduler was paused for the 22:00 deploy and not resumed until 06:10.',
    handoffFromBotId: 'bot_ledger',
    askedBotId: null,
    refusal: null,
    parentId: 'msg_tm_lead',
    partOf: 'msg_tm_lead',
    triggerDepth: 2,
    createdAt: iso(38 * MIN - 5_000),
  },
  /* Team run, still going. */
  {
    id: 'msg_tl_h1',
    threadId: 'th_ops_team_live',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Is everything ready for payday on Friday? Check the payouts and the export both.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(4 * MIN),
  },
  {
    id: 'msg_br_h1',
    threadId: 'th_ops_brief',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Kettle & Co emailed again about INV-2310. Can you deal with it?',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(2 * MIN),
    route: { intent: 'chat', confidence: 1, source: 'default', reason: 'A conversation', botId: 'bot_triage', runId: 'run_br', picked: { botId: 'bot_triage', source: 'rules', why: 'Mentions emailed and due' } },
  },
  {
    id: 'msg_br_bot',
    threadId: 'th_ops_brief',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: '',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_br_h1',
    triggerDepth: 1,
    createdAt: iso(2 * MIN - 1_000),
  },
  {
    id: 'msg_tl_lead',
    threadId: 'th_ops_team_live',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: '',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: 'msg_tl_h1',
    triggerDepth: 1,
    createdAt: iso(4 * MIN - 2_000),
  },
  {
    id: 'msg_tl_p1',
    threadId: 'th_ops_team_live',
    authorKind: 'bot',
    authorId: 'bot_triage',
    bodyMd: 'No one has written in about Friday’s payouts. One supplier, Brightline, asked on Tuesday whether their bank details change took effect; it did, on 21 Oct.',
    handoffFromBotId: 'bot_ledger',
    askedBotId: null,
    refusal: null,
    parentId: 'msg_tl_lead',
    partOf: 'msg_tl_lead',
    triggerDepth: 2,
    createdAt: iso(3 * MIN),
  },
  {
    id: 'msg_tl_p2',
    threadId: 'th_ops_team_live',
    authorKind: 'bot',
    authorId: 'bot_repo',
    bodyMd: '',
    handoffFromBotId: 'bot_ledger',
    askedBotId: null,
    refusal: null,
    parentId: 'msg_tl_lead',
    partOf: 'msg_tl_lead',
    triggerDepth: 2,
    createdAt: iso(3 * MIN - 1_000),
  },
];

/* ------------------------------------------------------------------ */
/* Runs, steps, tool calls                                             */
/* ------------------------------------------------------------------ */

const runs: Run[] = [
  {
    id: 'run_tm_lead',
    messageId: 'msg_tm_lead',
    threadId: 'th_ops_team',
    botId: 'bot_ledger',
    status: 'done',
    prompt: 'Month-end check',
    error: null,
    tokensIn: 4_200,
    tokensOut: 380,
    tokensCached: 0,
    costUsd: 0.0094,
    startedAt: iso(40 * MIN),
    endedAt: iso(39 * MIN),
    routineId: null,
    initiator: 'person',
  },
  {
    id: 'run_tm_p1',
    messageId: 'msg_tm_p1',
    threadId: 'th_ops_team',
    botId: 'bot_triage',
    status: 'done',
    prompt: 'Find customer emails about invoices this week',
    error: null,
    tokensIn: 4_200,
    tokensOut: 380,
    tokensCached: 0,
    costUsd: 0.0094,
    startedAt: iso(40 * MIN - 20_000),
    endedAt: iso(38 * MIN),
    routineId: null,
    initiator: 'handoff',
  },
  {
    id: 'run_tm_p2',
    messageId: 'msg_tm_p2',
    threadId: 'th_ops_team',
    botId: 'bot_repo',
    status: 'done',
    prompt: 'Check the payout-export job ran every night this week',
    error: null,
    tokensIn: 4_200,
    tokensOut: 380,
    tokensCached: 0,
    costUsd: 0.0094,
    startedAt: iso(40 * MIN - 20_000),
    endedAt: iso(38 * MIN - 5_000),
    routineId: null,
    initiator: 'handoff',
  },
  {
    id: 'run_br',
    messageId: 'msg_br_bot',
    threadId: 'th_ops_brief',
    botId: 'bot_triage',
    status: 'running',
    prompt: 'Kettle & Co emailed again about INV-2310. Can you deal with it?',
    error: null,
    tokensIn: 2_100,
    tokensOut: 90,
    tokensCached: 0,
    costUsd: 0.0031,
    startedAt: iso(2 * MIN),
    endedAt: null,
    routineId: null,
    initiator: 'person',
  },
  {
    id: 'run_tl_lead',
    messageId: 'msg_tl_lead',
    threadId: 'th_ops_team_live',
    botId: 'bot_ledger',
    status: 'running',
    prompt: 'Is everything ready for payday?',
    error: null,
    tokensIn: 4_200,
    tokensOut: 380,
    tokensCached: 0,
    costUsd: 0.0094,
    startedAt: iso(4 * MIN),
    endedAt: null,
    routineId: null,
    initiator: 'person',
  },
  {
    id: 'run_tl_p1',
    messageId: 'msg_tl_p1',
    threadId: 'th_ops_team_live',
    botId: 'bot_triage',
    status: 'done',
    prompt: 'Check for customer or supplier emails about Friday payouts',
    error: null,
    tokensIn: 4_200,
    tokensOut: 380,
    tokensCached: 0,
    costUsd: 0.0094,
    startedAt: iso(4 * MIN - 10_000),
    endedAt: iso(3 * MIN),
    routineId: null,
    initiator: 'handoff',
  },
  {
    id: 'run_tl_p2',
    messageId: 'msg_tl_p2',
    threadId: 'th_ops_team_live',
    botId: 'bot_repo',
    /* Stopped on your yes (apr_ops_export): the #ops home's "Waiting on you" approval. */
    status: 'awaiting_approval',
    prompt: 'Check the payout-export job is scheduled for Friday',
    error: null,
    tokensIn: 4_200,
    tokensOut: 380,
    tokensCached: 0,
    costUsd: 0.0094,
    startedAt: iso(4 * MIN - 10_000),
    endedAt: null,
    routineId: null,
    initiator: 'handoff',
  },
  {
    id: 'run_rl1',
    messageId: 'msg_rl_b1',
    threadId: 'th_ops_relay',
    botId: 'bot_triage',
    status: 'done',
    prompt: 'Pull every supplier invoice that came in this week',
    error: null,
    tokensIn: 18_400,
    tokensOut: 1_210,
    tokensCached: 9_800,
    costUsd: 0.0412,
    startedAt: iso(20 * MIN),
    endedAt: iso(19 * MIN),
    routineId: null,
    initiator: 'person',
  },
  {
    id: 'run_rl2',
    messageId: 'msg_rl_b2',
    threadId: 'th_ops_relay',
    botId: 'bot_ledger',
    status: 'running',
    prompt: "Reconcile those invoices against this week's payouts",
    error: null,
    tokensIn: 6_100,
    tokensOut: 220,
    tokensCached: 0,
    costUsd: 0.0105,
    startedAt: iso(15 * MIN),
    endedAt: null,
    routineId: null,
    initiator: 'person',
  },
  {
    id: 'run_rl3',
    messageId: 'msg_rl_b3',
    threadId: 'th_ops_relay',
    botId: 'bot_repo',
    status: 'failed',
    prompt: 'Check the payout export script still runs on main',
    error: 'Execution failed: the connector timed out after 600s.',
    tokensIn: 3_900,
    tokensOut: 140,
    tokensCached: 0,
    costUsd: 0.0061,
    startedAt: iso(90 * 1000),
    endedAt: iso(60 * 1000),
    routineId: null,
    initiator: 'person',
  },
  {
    id: 'run_1',
    messageId: 'msg_2',
    threadId: 'th_fastify',
    botId: 'bot_repo',
    status: 'done',
    prompt: 'Is Fastify 5 safe for api-gateway? Check what we use.',
    error: null,
    tokensIn: 48_210,
    tokensOut: 3_140,
    tokensCached: 31_500,
    costUsd: 0.1349,
    startedAt: iso(52 * MIN),
    endedAt: iso(48 * MIN),
    routineId: null,
    initiator: 'person',
    client: 'Acme',
    // Why this model: the Gateway's headers for the call that wrote the reply.
    // A short message, but fourteen tools: the router's tool floor decided it.
    route: {
      engine: 'lobstack',
      model: 'claude-sonnet-5',
      requested: 'auto',
      routed: true,
      tier: 'standard',
      complexity: 14,
      tools: 14,
      requestId: 'req_7f3a91c2e0',
    },
  },
  {
    id: 'run_2',
    messageId: 'msg_4',
    threadId: 'th_fastify',
    botId: 'bot_repo',
    status: 'awaiting_approval',
    prompt: 'Branch it, make the four call-site changes, leave the lockfile alone.',
    error: null,
    tokensIn: 12_880,
    tokensOut: 690,
    tokensCached: 41_020,
    costUsd: 0.0399,
    startedAt: iso(3 * MIN),
    endedAt: null,
    routineId: null,
    initiator: 'person',
    client: 'Acme',
  },
  {
    id: 'run_eng',
    messageId: 'msg_eng_2',
    threadId: 'th_eng_flaky',
    botId: 'bot_repo',
    status: 'awaiting_approval',
    prompt: 'Work out what is racing in the auth suite.',
    error: null,
    tokensIn: 31_400,
    tokensOut: 1_820,
    tokensCached: 18_000,
    costUsd: 0.0812,
    startedAt: iso(19 * MIN),
    endedAt: null,
    routineId: null,
    initiator: 'person',
    client: null,
  },
  {
    id: 'run_triage',
    messageId: 'msg_triage_2',
    threadId: 'th_triage_morning',
    botId: 'bot_triage',
    status: 'running',
    prompt: 'What came in overnight?',
    error: null,
    tokensIn: 96_400,
    tokensOut: 5_210,
    tokensCached: 120_800,
    costUsd: 0.3492,
    startedAt: iso(9 * MIN),
    endedAt: null,
    routineId: 'rtn_sweep',
    initiator: 'routine',
    client: 'Globex',
  },
  {
    id: 'run_ledger',
    messageId: 'msg_ledger_2',
    threadId: 'th_ledger_payout',
    botId: 'bot_ledger',
    status: 'failed',
    prompt: 'Reconcile yesterday.',
    error: 'stripe: 401 restricted key missing rak_read on payouts',
    tokensIn: 8_900,
    tokensOut: 420,
    tokensCached: 0,
    costUsd: 0.0220,
    startedAt: iso(25 * HOUR + 4 * MIN),
    endedAt: iso(25 * HOUR),
    routineId: null,
    initiator: 'person',
    client: 'Initech',
  },
];

interface StepSeed {
  runId: string;
  /** How the cost is known. Defaults to metered when the seed models a Gateway receipt. */
  costBasis?: Step['costBasis'];
  kind: Step['kind'];
  summary: string;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  costUsd: number;
  latencyMs: number;
  agoMs: number;
  /** What the model reasoned, for a think step that streamed it. */
  reasoning?: string;
  /** The Gateway's baseline, when the seed is modelling a Gateway step. */
  savingsUsd?: number;
  baselineModel?: string;
  baselineReason?: BaselineReason;
  baselineCostUsd?: number;
  tool?: {
    server: string;
    tool: string;
    args: unknown;
    result: unknown;
    readOnly: boolean;
    ok: boolean | null;
  };
}

const stepSeeds: StepSeed[] = [
  /* Inbox Triage, live: read the email, then put the question to the team's brief. */
  {
    runId: 'run_br',
    kind: 'tool',
    summary: 'gmail/read_email',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 900,
    agoMs: 100 * 1000,
    tool: { server: 'gmail', tool: 'read_email', readOnly: true, ok: true, args: { id: 'kettle-2310' }, result: { from: 'Kettle & Co', subject: 'INV-2310 due date' } },
  },
  {
    runId: 'run_br',
    kind: 'tool',
    summary: 'harness/update_brief',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 20,
    agoMs: 10 * 1000,
    tool: {
      server: 'harness',
      tool: 'update_brief',
      readOnly: true,
      ok: true,
      args: { add: { kind: 'question', text: 'Can Kettle & Co move the INV-2310 due date to 31 Oct?' } },
      result: { ok: true, added: { id: 'brf_ops_q2', kind: 'question' } },
    },
  },
  /* The month-end lead: split the work, then noted what the team will need (agent channels, step 3). */
  {
    runId: 'run_tm_lead',
    kind: 'tool',
    summary: 'harness/split_work',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 61_000,
    agoMs: 40 * MIN - 5_000,
    tool: {
      server: 'harness',
      tool: 'split_work',
      readOnly: false,
      ok: true,
      args: { tasks: [{ bot: 'Inbox Triage', task: 'Find customer emails about invoices this week' }, { bot: 'Repo Watcher', task: 'Check the payout-export job ran every night this week' }] },
      result: { ok: true, results: [{ bot: 'Inbox Triage', ok: true }, { bot: 'Repo Watcher', ok: true }] },
    },
  },
  /* The live payday lead, reading the team's checklist from the Library while the parts run. */
  {
    runId: 'run_tl_lead',
    kind: 'tool',
    summary: 'harness/read_library_file',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 380,
    agoMs: 3 * MIN,
    tool: {
      server: 'harness',
      tool: 'read_library_file',
      readOnly: true,
      ok: true,
      args: { file: 'art_payday_list' },
      result: { id: 'art_payday_list', name: 'payday-checklist.docx', title: 'Payday checklist', version: 2, readAs: 'text extracted from the document', text: '1. Payout export ran every night\n2. No supplier disputes open' },
    },
  },
  /* ...then read back last month's checklist from the Library: no folder, a channel. */
  {
    runId: 'run_tm_lead',
    kind: 'tool',
    summary: 'harness/list_library_files',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 30,
    agoMs: 39 * MIN + 40_000,
    tool: {
      server: 'harness',
      tool: 'list_library_files',
      readOnly: true,
      ok: true,
      args: { search: 'month-end' },
      result: { files: [{ id: 'art_close_sep', name: 'month-end-close-checklist.docx', title: 'Month-end close checklist', kind: 'file', version: 3, versions: 3 }] },
    },
  },
  {
    runId: 'run_tm_lead',
    kind: 'tool',
    summary: 'harness/read_library_file',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 420,
    agoMs: 39 * MIN + 30_000,
    tool: {
      server: 'harness',
      tool: 'read_library_file',
      readOnly: true,
      ok: true,
      args: { file: 'art_close_sep' },
      result: {
        id: 'art_close_sep',
        name: 'month-end-close-checklist.docx',
        title: 'Month-end close checklist',
        version: 3,
        readAs: 'text extracted from the document',
        text: '1. Reconcile the payout export against the bank feed\n2. Chase invoices over 30 days\n3. Post accruals',
      },
    },
  },
  {
    runId: 'run_tm_lead',
    kind: 'tool',
    summary: 'harness/update_brief',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 20,
    agoMs: 39 * MIN + 10_000,
    tool: {
      server: 'harness',
      tool: 'update_brief',
      readOnly: true,
      ok: true,
      args: { add: { kind: 'fact', text: 'The payout export runs nightly at 02:00 and is paused during deploys.' } },
      result: { ok: true, added: { id: 'brf_ops_f4', kind: 'fact' } },
    },
  },
  {
    runId: 'run_tm_lead',
    kind: 'tool',
    summary: 'harness/update_brief',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 20,
    agoMs: 39 * MIN + 5_000,
    tool: {
      server: 'harness',
      tool: 'update_brief',
      readOnly: true,
      ok: true,
      args: { add: { kind: 'question', text: "Re-run Tuesday's skipped payout export now, or catch it up in Friday's?" } },
      result: { ok: true, added: { id: 'brf_ops_q1', kind: 'question' } },
    },
  },
  /* The live team part: Repo Watcher is looking at the export job's runs. */
  {
    runId: 'run_tl_p2',
    kind: 'tool',
    summary: 'github/get_workflow_run',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 640,
    agoMs: 40 * 1000,
    tool: {
      server: 'github',
      tool: 'get_workflow_run',
      readOnly: true,
      ok: null,
      args: { workflow: 'payout-export.yml' },
      result: null,
    },
  },
  {
    runId: 'run_1',
    kind: 'think',
    summary: 'Work out which v5 changes could touch this service',
    model: 'gpt-5.6-luna',
    tokensIn: 2_100,
    tokensOut: 210,
    tokensCached: 0,
    costUsd: 0.0007,
    latencyMs: 1_240,
    agoMs: 52 * MIN,
    // The caller asked for Sonnet and the router served Luna. Like for like,
    // and the only case the UI is allowed to call a saving.
    savingsUsd: 0.0055,
    baselineModel: 'claude-sonnet-5',
    baselineReason: 'named',
    baselineCostUsd: 0.0062,
  },
  {
    runId: 'run_1',
    kind: 'tool',
    summary: 'Read the manifest to see the pinned versions',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 86,
    agoMs: 52 * MIN - 4_000,
    tool: {
      server: 'filesystem',
      tool: 'read_file',
      readOnly: true,
      ok: true,
      args: { path: 'services/api-gateway/package.json' },
      result: {
        bytes: 1_842,
        dependencies: {
          fastify: '^4.28.1',
          '@fastify/cors': '^9.0.1',
          '@fastify/helmet': '^12.0.1',
          'fastify-plugin': '^4.5.1',
        },
      },
    },
  },
  {
    runId: 'run_1',
    kind: 'tool',
    summary: 'Find every call site of the removed reply.status API',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 412,
    agoMs: 51 * MIN,
    tool: {
      server: 'filesystem',
      tool: 'grep',
      readOnly: true,
      ok: true,
      args: { pattern: 'reply\\.status\\(', path: 'services/api-gateway/src', glob: '**/*.ts' },
      result: {
        matches: [
          { file: 'src/server.ts', line: 31, text: 'reply.status(err.statusCode ?? 500).send(...)' },
          { file: 'src/routes/health.ts', line: 12, text: 'reply.status(200).send({ ok: true })' },
          { file: 'src/routes/health.ts', line: 19, text: 'reply.status(503).send({ ok: false })' },
          { file: 'src/plugins/auth.ts', line: 74, text: 'reply.status(401).send(unauthorised)' },
        ],
        count: 4,
      },
    },
  },
  {
    runId: 'run_1',
    kind: 'tool',
    summary: 'Check the v5 release notes against those APIs',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 1_910,
    agoMs: 50 * MIN,
    tool: {
      server: 'github',
      tool: 'get_release',
      readOnly: true,
      ok: true,
      args: { owner: 'fastify', repo: 'fastify', tag: 'v5.0.0' },
      result: {
        tag: 'v5.0.0',
        breaking: [
          'Removed reply.status() in favour of reply.code()',
          'Minimum Node.js is now 20',
          'Plugin metadata must declare fastify: 5.x',
        ],
      },
    },
  },
  {
    runId: 'run_1',
    kind: 'think',
    summary: 'Compare the breaking list against our four call sites and two plugins',
    reasoning:
      'The changelog lists eleven breaking changes, but only the ones that touch what we call matter.\n\n' +
      'We call reply.status() in four places and register two plugins, @fastify/cors and @fastify/helmet. ' +
      'Of the eleven, three apply: the reply.status chaining change, the plugin encapsulation change, and the removed ' +
      'logger option. The first one bites in server.ts, where the status call is chained after send.\n\n' +
      'So: bump the three packages, move the one status() call before send(), and leave the rest alone.',
    model: 'claude-sonnet-5',
    tokensIn: 44_010,
    tokensOut: 1_180,
    tokensCached: 31_500,
    costUsd: 0.1029,
    latencyMs: 7_420,
    agoMs: 49 * MIN,
  },
  {
    runId: 'run_1',
    kind: 'tool',
    summary: 'Write the notes down',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 40,
    agoMs: 48 * MIN + 2_000,
    tool: {
      server: 'builtin',
      tool: 'write_file',
      readOnly: false,
      ok: true,
      args: { path: 'docs/fastify-5.md' },
      result: { ok: true },
    },
  },
  {
    runId: 'run_1',
    kind: 'message',
    summary: 'Write up the three things that touch us',
    model: 'claude-sonnet-5',
    tokensIn: 2_100,
    tokensOut: 1_750,
    tokensCached: 0,
    costUsd: 0.0313,
    latencyMs: 5_180,
    agoMs: 48 * MIN,
  },

  {
    runId: 'run_2',
    kind: 'tool',
    summary: 'Cut the branch from main',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 640,
    agoMs: 3 * MIN,
    tool: {
      server: 'github',
      tool: 'create_branch',
      readOnly: false,
      ok: true,
      args: { owner: 'northwind', repo: 'api-gateway', branch: 'deps/fastify-5', from: 'main' },
      result: { ref: 'refs/heads/deps/fastify-5', sha: 'a3f19c2e4b7d1f08a9c3', created: true },
    },
  },
  {
    runId: 'run_2',
    kind: 'think',
    summary: 'Order the edits so the manifest and the call sites land together',
    model: 'claude-sonnet-5',
    tokensIn: 12_880,
    tokensOut: 690,
    tokensCached: 41_020,
    costUsd: 0.0399,
    latencyMs: 3_050,
    agoMs: 2 * MIN,
    // `auto`: the bot named no model, so the Gateway measured against the
    // priciest one this plan allows. Not a saving anybody asked for, and the
    // step trace has to say so.
    savingsUsd: 0.0912,
    baselineModel: 'gpt-5.5',
    baselineReason: 'plan_ceiling',
    baselineCostUsd: 0.1311,
  },
  {
    runId: 'run_2',
    kind: 'tool',
    summary: 'Apply the version bump and the first call-site change',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 0,
    agoMs: 70 * 1000,
    tool: {
      server: 'filesystem',
      tool: 'apply_patch',
      readOnly: false,
      ok: null,
      args: { files: ['services/api-gateway/package.json', 'services/api-gateway/src/server.ts'] },
      result: null,
    },
  },

  {
    runId: 'run_eng',
    kind: 'tool',
    summary: 'Pull the three failed CI runs',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 1_120,
    agoMs: 19 * MIN,
    tool: {
      server: 'github',
      tool: 'get_workflow_run',
      readOnly: true,
      ok: true,
      args: { owner: 'northwind', repo: 'api-gateway', workflow: 'ci.yml', status: 'failure' },
      result: { total: 3, runs: [{ id: 9912 }, { id: 9907 }, { id: 9894 }] },
    },
  },
  {
    runId: 'run_eng',
    kind: 'think',
    summary: 'Locate the racing read of Date.now()',
    model: 'claude-sonnet-5',
    tokensIn: 31_400,
    tokensOut: 1_820,
    tokensCached: 18_000,
    costUsd: 0.0812,
    latencyMs: 6_900,
    agoMs: 13 * MIN,
  },
  {
    runId: 'run_eng',
    kind: 'tool',
    summary: 'Run the auth suite twenty times to measure the failure rate',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 0,
    agoMs: 11 * MIN,
    tool: {
      server: 'builtin',
      tool: 'shell',
      readOnly: false,
      ok: null,
      args: { command: 'pnpm -F api-gateway vitest run auth/session.test.ts --repeat 20' },
      result: null,
    },
  },

  /* The failed run, told in full: it read its own notes, priced two model
     calls on the Gateway, and stopped at the one tool that failed. */
  {
    runId: 'run_ledger',
    kind: 'think',
    summary: 'Model call',
    model: 'claude-sonnet-5',
    tokensIn: 5_600,
    tokensOut: 260,
    tokensCached: 0,
    costUsd: 0.0142,
    costBasis: 'metered',
    latencyMs: 2_400,
    agoMs: 25 * HOUR + 4 * MIN - 2_400,
  },
  {
    runId: 'run_ledger',
    kind: 'tool',
    summary: 'harness/query_table',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 60,
    agoMs: 25 * HOUR + 4 * MIN - 2_600,
    tool: {
      server: 'harness',
      tool: 'query_table',
      readOnly: true,
      ok: true,
      args: { table: 'Payouts', filters: [{ column: 'Date', op: 'is', value: '2026-09-02' }] },
      result: { table: 'Payouts', matching: 14, returned: 14 },
    },
  },
  {
    runId: 'run_ledger',
    kind: 'think',
    summary: 'Model call',
    model: 'claude-sonnet-5',
    tokensIn: 3_300,
    tokensOut: 160,
    tokensCached: 0,
    costUsd: 0.0078,
    costBasis: 'estimated',
    latencyMs: 1_900,
    agoMs: 25 * HOUR + 3 * MIN + 20_000,
  },
  {
    runId: 'run_ledger',
    kind: 'tool',
    summary: 'Fetch the payout report for 2 September',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 780,
    agoMs: 25 * HOUR + 3 * MIN,
    tool: {
      server: 'stripe',
      tool: 'list_payouts',
      readOnly: true,
      ok: false,
      args: { created: { gte: 1_756_684_800 }, limit: 100 },
      result: {
        error: {
          type: 'invalid_request_error',
          code: 'api_key_insufficient_scope',
          message: 'The provided key does not have the required rak_read permission on payouts.',
        },
        status: 401,
      },
    },
  },
  {
    runId: 'run_ledger',
    kind: 'error',
    summary: 'Stripe rejected the key; stopping before touching the ledger',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 4,
    agoMs: 25 * HOUR,
  },

  {
    runId: 'run_triage',
    kind: 'tool',
    summary: 'List unread threads in the support inbox',
    model: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    latencyMs: 1_460,
    agoMs: 9 * MIN,
    tool: {
      server: 'gmail',
      tool: 'search_threads',
      readOnly: true,
      ok: true,
      args: { query: 'to:support@northwind.com is:unread newer_than:1d', limit: 50 },
      result: { threads: 19, oldest: '2026-09-02T22:04:11Z' },
    },
  },
  {
    runId: 'run_triage',
    kind: 'think',
    summary: 'Classify nineteen threads',
    model: 'gpt-5.4',
    tokensIn: 96_400,
    tokensOut: 5_210,
    tokensCached: 120_800,
    costUsd: 0.3492,
    latencyMs: 14_200,
    agoMs: 5 * MIN,
  },
];

const steps: Step[] = [];
const toolCalls: ToolCall[] = [];
{
  const ordinals = new Map<string, number>();
  stepSeeds.forEach((seed, i) => {
    const ordinal = (ordinals.get(seed.runId) ?? 0) + 1;
    ordinals.set(seed.runId, ordinal);
    const stepId = `stp_${i + 1}`;
    steps.push({
      id: stepId,
      runId: seed.runId,
      ordinal,
      kind: seed.kind,
      summary: seed.summary,
      model: seed.model,
      tokensIn: seed.tokensIn,
      tokensOut: seed.tokensOut,
      tokensCached: seed.tokensCached,
      costUsd: seed.costUsd,
      costBasis: seed.model ? (seed.costBasis ?? (seed.baselineReason ? 'metered' : 'estimated')) : null,
      savingsUsd: seed.savingsUsd ?? null,
      baselineModel: seed.baselineModel ?? null,
      baselineReason: seed.baselineReason ?? null,
      baselineCostUsd: seed.baselineCostUsd ?? null,
      latencyMs: seed.latencyMs,
      createdAt: iso(seed.agoMs),
      reasoning: seed.reasoning ?? null,
    });
    if (seed.tool) {
      toolCalls.push({
        id: `tc_${i + 1}`,
        stepId,
        runId: seed.runId,
        server: seed.tool.server,
        tool: seed.tool.tool,
        argsJson: JSON.stringify(seed.tool.args),
        resultJson: seed.tool.result === null ? null : JSON.stringify(seed.tool.result),
        isReadOnly: seed.tool.readOnly,
        ok: seed.tool.ok,
        injection: null,
        createdAt: iso(seed.agoMs),
      });
    }
  });
}

/* Saved logins (fixtures/logins.ts): Ledger's secure form, its first sign-in, and a refusal. */
threads.push(...LOGIN_THREADS);
messages.push(...LOGIN_MESSAGES);
runs.push(...LOGIN_RUNS);
steps.push(...LOGIN_STEPS);
toolCalls.push(...LOGIN_TOOL_CALLS);
/* Files on the computer (fixtures/localFiles.ts): Ledger asking to read the Q3 plan on the Desktop. */
threads.push(...LOCAL_FILE_THREADS);
messages.push(...LOCAL_FILE_MESSAGES);
runs.push(...LOCAL_FILE_RUNS);
steps.push(...LOCAL_FILE_STEPS);
toolCalls.push(...LOCAL_FILE_TOOL_CALLS);

/* Keys, cards and bank accounts (fixtures/credentials.ts): a key asked for, a key used in a command, a card and its checkout. */
threads.push(...CREDENTIAL_THREADS);
messages.push(...CREDENTIAL_MESSAGES);
runs.push(...CREDENTIAL_RUNS);
steps.push(...CREDENTIAL_STEPS);
toolCalls.push(...CREDENTIAL_TOOL_CALLS);
/* In-chat setup (fixtures/setup.ts): Triage asks for Notion, Linear, Stripe and a skill with one card each. */
threads.push(...SETUP_THREADS);
messages.push(...SETUP_MESSAGES);
runs.push(...SETUP_RUNS);
steps.push(...SETUP_STEPS);
toolCalls.push(...SETUP_TOOL_CALLS);

/* ------------------------------------------------------------------ */
/* Approvals                                                           */
/* ------------------------------------------------------------------ */

const approvals: Approval[] = [
  {
    id: 'apr_write',
    runId: 'run_2',
    threadId: 'th_fastify',
    botId: 'bot_repo',
    requestId: 'rq_9f2a41',
    kind: 'write',
    intention:
      'Bump fastify, @fastify/cors and fastify-plugin, and switch the first reply.status() call to reply.code()',
    target: '2 files in services/api-gateway',
    detail: DIFF,
    detailJson: JSON.stringify({
      kind: 'write',
      server: null,
      target: '2 files in services/api-gateway',
      readOnly: false,
      canRememberForSession: false,
    }),
    state: 'pending',    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: iso(70 * 1000),
  },
  {
    id: 'apr_shell',
    runId: 'run_eng',
    threadId: 'th_eng_flaky',
    botId: 'bot_repo',
    requestId: 'rq_3c8d17',
    kind: 'shell',
    intention: 'Run the auth suite twenty times to measure how often it actually fails',
    target: 'pnpm',
    detail: 'pnpm -F api-gateway vitest run auth/session.test.ts --repeat 20 --reporter dot',
    detailJson: JSON.stringify({
      kind: 'shell',
      server: null,
      target: 'pnpm',
      readOnly: false,
      canRememberForSession: true,
      towardAskingLess: { have: 8, need: 10 },
    }),
    state: 'pending',    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: iso(11 * MIN),
  },
  {
    id: 'apr_print',
    runId: 'run_ledger',
    threadId: 'th_ledger_payout',
    botId: 'bot_ledger',
    requestId: 'rq_7b1c55',
    kind: 'write',
    intention: 'Print Tax 2026 checklist.md',
    target: 'print:Office Printer|C:\\Users\\dan\\Documents\\Finance\\Tax 2026 checklist.md',
    detail: 'Printer: Office Printer\nCopies: 2\nColor: Black and white',
    detailJson: JSON.stringify({ kind: 'write', server: null, target: 'Office Printer', readOnly: false, canRememberForSession: false }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: iso(24 * MIN),
  },
  /*
   * The channel home (agent channels, steps 6-8): Repo Watcher's part of the
   * payday check found Tuesday's export missing and asks to re-run it, so
   * #ops has an approval waiting -- beside Ledger's month-end question.
   */
  {
    id: 'apr_ops_export',
    runId: 'run_tl_p2',
    threadId: 'th_ops_team_live',
    botId: 'bot_repo',
    requestId: 'rq_5e01c9',
    kind: 'mcp',
    intention: 'Re-run Tuesday’s payout export so Friday’s payouts are on record',
    target: 'github/rerun_workflow',
    detail: JSON.stringify({ owner: 'northwind', repo: 'payouts', workflow: 'payout-export.yml', run: 'tue-22' }, null, 2),
    detailJson: JSON.stringify({
      kind: 'mcp',
      server: 'github',
      target: 'github/rerun_workflow',
      readOnly: false,
      canRememberForSession: true,
    }),
    state: 'pending',    initiator: 'handoff',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: iso(30 * 1000),
  },
  {
    id: 'apr_branch',
    runId: 'run_2',
    threadId: 'th_fastify',
    botId: 'bot_repo',
    requestId: 'rq_77b204',
    kind: 'mcp',
    intention: 'Cut a branch for the dependency bump',
    target: 'github/create_branch',
    detail: JSON.stringify(
      { owner: 'northwind', repo: 'api-gateway', branch: 'deps/fastify-5', from: 'main' },
      null,
      2,
    ),
    detailJson: JSON.stringify({
      kind: 'mcp',
      server: 'github',
      target: 'github/create_branch',
      readOnly: false,
      canRememberForSession: true,
    }),
    state: 'granted',    initiator: 'person',
    decidedBy: null,
    rememberRule: 'github/create_branch where repo=api-gateway',
    decidedAt: iso(3 * MIN),
    createdAt: iso(3 * MIN + 20_000),
  },
  {
    id: 'apr_refund',
    runId: 'run_ledger',
    threadId: 'th_ledger_payout',
    botId: 'bot_ledger',
    requestId: 'rq_ab1129',
    kind: 'mcp',
    intention: 'Issue a refund of $1,240 to Harlow Foods',
    target: 'stripe/create_refund',
    detail: JSON.stringify({ charge: 'ch_3Qz…', amount: 124000, currency: 'usd' }, null, 2),
    detailJson: JSON.stringify({
      kind: 'mcp',
      server: 'stripe',
      target: 'stripe/create_refund',
      readOnly: false,
      canRememberForSession: false,
    }),
    state: 'denied',    initiator: 'person',
    decidedBy: 'person',
    rememberRule: null,
    /* Inside the run it belongs to, so its timeline reads in order: asked
       after the second model call, denied eight seconds later. */
    decidedAt: iso(25 * HOUR + 3 * MIN + 10_000),
    createdAt: iso(25 * HOUR + 3 * MIN + 18_000),
  },
  {
    /* Nobody answered before the run ended. Its own outcome, and worth seeing. */
    id: 'apr_stale',
    runId: 'run_triage',
    threadId: 'th_triage_morning',
    botId: 'bot_triage',
    requestId: 'rq_5510ec',
    kind: 'write',
    intention: 'Append this morning’s summary to notes/handover.md',
    target: 'notes/handover.md',
    detail: '--- a/notes/handover.md\n+++ b/notes/handover.md\n@@ -4,0 +5 @@\n+Overnight: 3 refunds, 1 chargeback.\n',
    detailJson: JSON.stringify({
      kind: 'write',
      server: null,
      target: 'notes/handover.md',
      readOnly: false,
      canRememberForSession: true,
    }),
    state: 'expired',    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: iso(DAY),
    createdAt: iso(DAY + 5 * MIN),
  },
  {
    /*
     * A bot asked to set up a trigger because the person said "tell me when a
     * new order comes in". Persistent configuration, so it always asks -- and
     * the card offers two strengths of yes, off being the default one.
     */
    id: 'apr_trigger',
    runId: 'run_triage',
    threadId: 'th_triage_morning',
    botId: 'bot_triage',
    requestId: 'rq_77b0c2',
    kind: 'trigger',
    intention: 'Set up an event: New shop order',
    target: 'trigger:new:webhook:New shop order',
    detail: [
      'Name: New shop order',
      'When: A webhook sent to its own lobstack.ai address, signed by Stripe',
      'Filter: Only when json.type is “checkout.session.completed”',
      'Agent: Triage',
      'Posts to: #ops, a new conversation each time',
      'Limits: At most 6 a minute and 100 a day',
      'It runs with nobody watching: no commands, no clicks on websites, no payments.',
      '',
      'What the agent will be told:',
      'A new order came in. Say who ordered what, and flag anything unusual about the amount or the address.',
      '',
      'The order:',
      '{{json.data.object}}',
    ].join('\n'),
    detailJson: JSON.stringify({
      kind: 'trigger',
      server: 'harness',
      target: 'trigger:new:webhook:New shop order',
      readOnly: false,
      canRememberForSession: false,
    }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: iso(2 * MIN),
  },
];
approvals.push(...LOGIN_APPROVALS);
approvals.push(...LOCAL_FILE_APPROVALS);
approvals.push(...CREDENTIAL_APPROVALS);
approvals.push(...SETUP_APPROVALS);

/** How long Counsel's card waits in the demo before it expires (UX 20). */
export const EXPIRE_AFTER_MS = 20_000;

/** Agents with a reply nobody has opened yet, on a first visit to the demo (UX 18). */
export const FIXTURE_UNREAD: readonly string[] = ['bot_studio', 'bot_triage'];

/**
 * What the daemon decides when it makes the row (core irreversible.ts): the
 * fixtures play a current daemon, so every card carries `irreversible`.
 */
function asTheDaemonDecides(a: Approval): Approval {
  if (typeof a.irreversible === 'boolean') return a;
  let d: { readOnly?: unknown; publishes?: unknown } = {};
  try { d = JSON.parse(a.detailJson ?? '{}') ?? {}; } catch { /* nothing structured */ }
  a.irreversible = irreversibleFor({ kind: a.kind, target: a.target, readOnly: d.readOnly === true, publishes: d.publishes === true });
  return a;
}
approvals.forEach(asTheDaemonDecides);

/* ------------------------------------------------------------------ */
/* Triggers                                                            */
/* ------------------------------------------------------------------ */

const TRIGGER_BASE = {
  toolAllowlist: [] as string[],
  sourceThreadId: null,
  repoFilter: null,
  actorLogin: null,
  secretRef: 'trigger:fixture',
  lastRefusalAt: null,
  lastRefusal: null,
  runsToday: 0,
  runsTodayDate: null,
  filter: { match: 'all' as const, conditions: [] },
  postChannelId: null,
  maxPerMinute: 6,
  maxPerDay: 100,
  createdBy: 'person' as const,
  inboxId: null,
  lastCheckAt: null,
  nextCheckAt: null,
};

const triggers: Trigger[] = [
  {
    ...TRIGGER_BASE,
    id: 'trg_orders',
    botId: 'bot_ledger',
    name: 'Console usage alerts',
    kind: 'custom',
    source: 'webhook',
    instructionMd:
      'The Lobstack Console sent an event. Say in two lines what happened and whether anyone needs to act.\n\nWhat arrived:\n{{body}}',
    enabled: true,
    config: { signature: 'lobstack' },
    filter: { match: 'all', conditions: [{ field: 'headers.x-lobstack-event', op: 'contains', value: 'usage' }] },
    postChannelId: 'ch_ops',
    inboxId: 'inb_console',
    lastEventAt: iso(14 * MIN),
    lastRunAt: iso(14 * MIN),
    createdAt: iso(6 * DAY),
  },
  {
    ...TRIGGER_BASE,
    id: 'trg_invoices',
    botId: 'bot_ledger',
    name: 'New invoice in the folder',
    kind: 'custom',
    source: 'folder',
    instructionMd: 'A file changed in the folder I asked you to watch: {{path}} ({{change}}). Open it and summarise what it is.',
    enabled: true,
    config: { path: '/Users/sam/Documents/Invoices', glob: '**/*.pdf', change: 'added', debounceMs: 2000 },
    maxPerDay: 40,
    lastEventAt: iso(3 * HOUR),
    lastRunAt: iso(3 * HOUR),
    createdAt: iso(12 * DAY),
  },
  {
    ...TRIGGER_BASE,
    id: 'trg_pricing',
    botId: 'bot_triage',
    name: 'Competitor pricing page',
    kind: 'custom',
    source: 'web',
    instructionMd: 'The page at {{url}} changed. Say what is different and whether it matters.\n\nWhat changed:\n{{changed}}',
    enabled: true,
    config: { url: 'https://example.com/pricing', everyMinutes: 60 },
    lastEventAt: iso(40 * MIN),
    lastRunAt: iso(2 * DAY),
    lastCheckAt: iso(40 * MIN),
    nextCheckAt: iso(-20 * MIN),
    createdAt: iso(9 * DAY),
  },
  {
    ...TRIGGER_BASE,
    id: 'trg_failed',
    botId: 'bot_repo',
    name: 'When a run fails',
    kind: 'custom',
    source: 'app',
    instructionMd: '{{bot}}’s run failed: {{error}}. Find out why and say what would fix it.',
    enabled: false,
    config: { event: 'run_failed', watchBotId: null },
    createdBy: 'bot',
    lastEventAt: null,
    lastRunAt: null,
    createdAt: iso(20 * MIN),
  },
  {
    ...TRIGGER_BASE,
    id: 'trg_ci',
    botId: 'bot_repo',
    name: 'api-gateway CI',
    kind: 'ci_failed',
    source: 'github',
    instructionMd: 'A check run has failed. Find out why and report it.',
    repoFilter: 'northwind/api-gateway',
    enabled: true,
    config: {},
    inboxId: 'inb_github',
    lastEventAt: iso(5 * HOUR),
    lastRunAt: iso(5 * HOUR),
    lastRefusalAt: iso(26 * MIN),
    lastRefusal: 'unmatched',
    createdAt: iso(30 * DAY),
  },
];

const triggerEvents: Record<string, TriggerEvent[]> = {
  trg_orders: [
    { id: 'tev_1', triggerId: 'trg_orders', deliveryId: 'evt_1', eventName: 'usage.threshold', outcome: 'ran', runId: 'run_ledger', threadId: 'th_ledger_payout', injectionJson: null, receivedAt: iso(14 * MIN), summary: 'A webhook arrived: usage.threshold', detail: null, test: false },
    { id: 'tev_2', triggerId: 'trg_orders', deliveryId: 'evt_2', eventName: 'key.created', outcome: 'filtered', runId: null, threadId: null, injectionJson: null, receivedAt: iso(52 * MIN), summary: 'A webhook arrived: key.created', detail: null, test: false },
    { id: 'tev_3', triggerId: 'trg_orders', deliveryId: 'evt_3', eventName: 'usage.threshold', outcome: 'signature', runId: null, threadId: null, injectionJson: null, receivedAt: iso(3 * HOUR), summary: 'A webhook arrived: usage.threshold', detail: 'The x-lobstack-signature header did not match the secret.', test: false },
    { id: 'tev_4', triggerId: 'trg_orders', deliveryId: 'test:1', eventName: 'webhook.test', outcome: 'ran', runId: 'run_ledger', threadId: 'th_ledger_payout', injectionJson: '[{"rule":"ignore-previous"}]', receivedAt: iso(6 * DAY), summary: 'A webhook arrived: order.created', detail: null, test: true },
  ],
  trg_pricing: [
    { id: 'tev_5', triggerId: 'trg_pricing', deliveryId: 'change:a', eventName: 'web.changed', outcome: 'ran', runId: 'run_triage', threadId: 'th_triage_morning', injectionJson: null, receivedAt: iso(2 * DAY), summary: 'Pricing changed', detail: null, test: false },
    { id: 'tev_6', triggerId: 'trg_pricing', deliveryId: 'baseline:a', eventName: 'web.check', outcome: 'baseline', runId: null, threadId: null, injectionJson: null, receivedAt: iso(9 * DAY), summary: 'First look: remembered what is there now. It fires the next time this changes.', detail: null, test: false },
  ],
};

/* ------------------------------------------------------------------ */
/* Connectors, routines, presence, spend                               */
/* ------------------------------------------------------------------ */

const connectors: Connector[] = [
  {
    id: 'con_slack',
    workspaceId: workspace.id,
    kind: 'slack',
    label: 'Slack — northwind',
    transport: 'http',
    configJson: JSON.stringify({ workspace: 'northwind' }),
    credentialRef: 'keychain:harness/slack/northwind',
    status: 'ready',
    statusMessage: 'Connected. 3 tools.',
    checkOutcome: 'reachable',
    checkedAt: iso(3 * HOUR),
    createdAt: iso(30 * DAY),
  },
  {
    id: 'con_stripe',
    workspaceId: workspace.id,
    kind: 'stripe-hosted',
    label: 'Stripe — Northwind',
    transport: 'http',
    configJson: JSON.stringify({}),
    credentialRef: 'keychain:harness/stripe/northwind',
    status: 'ready',
    statusMessage: 'Connected. Stripe accepted the sign-in.',
    checkOutcome: 'reachable',
    checkedAt: iso(5 * HOUR),
    createdAt: iso(38 * DAY),
  },
  {
    id: 'con_github',
    workspaceId: workspace.id,
    kind: 'github',
    label: 'GitHub — northwind',
    transport: 'http',
    configJson: JSON.stringify({ url: 'https://api.githubcopilot.com/mcp/', org: 'northwind' }),
    credentialRef: 'keychain:harness/github/northwind',
    status: 'ready',
    statusMessage: 'Connected. 31 tools. GitHub accepted the credentials.',
    checkOutcome: 'reachable',
    checkedAt: iso(12 * MIN),
    createdAt: iso(90 * DAY),
  },
  {
    id: 'con_fs',
    workspaceId: workspace.id,
    kind: 'filesystem',
    label: 'Filesystem — ~/code/northwind',
    transport: 'stdio',
    configJson: JSON.stringify({
      command: 'mcp-server-filesystem',
      args: ['/Users/dan/code/northwind'],
    }),
    credentialRef: null,
    status: 'ready',
    statusMessage: 'Connected. 6 tools.',
    checkOutcome: 'reachable',
    checkedAt: iso(12 * MIN),
    createdAt: iso(90 * DAY),
  },
  {
    id: 'con_gmail',
    workspaceId: workspace.id,
    kind: 'gmail',
    label: 'Gmail — support@northwind.com',
    transport: 'http',
    configJson: JSON.stringify({ url: 'https://mcp.northwind.dev/gmail', account: 'support@northwind.com' }),
    credentialRef: 'keychain:harness/gmail/support',
    status: 'error',
    statusMessage: 'The server refused the credentials: token expired (HTTP 401)',
    checkOutcome: 'auth_failed',
    checkedAt: iso(2 * DAY),
    createdAt: iso(60 * DAY),
  },
];

const catalog: ConnectorCatalogEntry[] = [
  {
    kind: 'github',
    label: 'GitHub',
    blurb: 'Repositories, pull requests, issues, workflow runs.',
    transport: 'http',
    fields: [
      {
        key: 'org',
        label: 'Organisation',
        placeholder: 'northwind',
        secret: false,
        required: true,
      },
      {
        key: 'token',
        label: 'Personal access token',
        placeholder: 'github_pat_...',
        secret: true,
        required: true,
        help: 'Needs repo and read:org. Fine-grained tokens work.',
        link: { url: 'https://github.com/settings/tokens', label: 'Create a token on GitHub' },
      },
    ],
    sampleTools: ['list_pull_requests', 'get_file_contents', 'create_branch', 'create_pull_request'],
    category: 'code',
    auth: 'token',
    status: 'available',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'core',
    examples: ['List the open issues labelled bug', 'Summarise what pull request #42 changes', 'Find where we call the payments API'],
  },
  {
    kind: 'postgres',
    label: 'Postgres',
    blurb: 'Read-only SQL against a database you name.',
    transport: 'stdio',
    fields: [
      {
        key: 'url',
        label: 'Connection string',
        placeholder: 'postgres://user@host:5432/db',
        secret: true,
        required: true,
        help: 'Use a role with SELECT only. The harness will not stop an agent from running DELETE.',
      },
      { key: 'schema', label: 'Default schema', placeholder: 'public', secret: false, required: false },
    ],
    sampleTools: ['query', 'list_tables', 'describe_table'],
    category: 'data',
    auth: 'token',
    status: 'available',
    useCases: ['engineering', 'operations', 'finance'],
    risk: 'writes',
    tier: 'standard',
    examples: ['How many people signed up last week?', 'Describe the orders table', 'Find customers with no orders'],
  },
  {
    kind: 'linear',
    label: 'Linear',
    blurb: 'Issues, projects and cycles.',
    transport: 'http',
    fields: [
      { key: 'team', label: 'Team key', placeholder: 'NW', secret: false, required: true },
      { key: 'api_key', label: 'API key', placeholder: 'lin_api_...', secret: true, required: true },
    ],
    sampleTools: ['create_issue', 'search_issues', 'update_issue', 'list_cycles'],
    category: 'projects',
    auth: 'token',
    status: 'available',
    useCases: ['engineering', 'operations', 'support'],
    risk: 'writes',
    tier: 'core',
    examples: ['List my issues due this week', 'File a bug in the Web team', 'Move ENG-123 to In Progress'],
  },
  {
    kind: 'notion-hosted',
    label: 'Notion',
    blurb: 'Search, read and write pages and databases. Sign in with Notion and pick what it can see.',
    transport: 'http',
    url: 'https://mcp.notion.com/mcp',
    fields: [],
    sampleTools: ['notion-search', 'notion-fetch', 'notion-create-pages', 'notion-update-page'],
    category: 'work',
    auth: 'signin',
    status: 'available',
    useCases: ['operations', 'content', 'sales', 'people'],
    risk: 'writes',
    tier: 'core',
    examples: ['Find the onboarding doc and summarise it', 'Turn these notes into a page', 'Update the roadmap page'],
  },
  {
    kind: 'vercel',
    label: 'Vercel',
    blurb: 'Projects, deployments and logs on Vercel, through Vercel’s own server.',
    transport: 'http',
    url: 'https://mcp.vercel.com',
    fields: [],
    sampleTools: ['list_projects', 'list_deployments', 'get_deployment', 'get_runtime_logs'],
    category: 'cloud',
    auth: 'signin',
    status: 'requested',
    useCases: ['engineering'],
    risk: 'writes',
    tier: 'standard',
    blocker: 'vendor',
    pendingNote: 'Vercel connects approved AI clients only. Waiting on Vercel to approve Lobstack.',
    examples: ['Did the last deploy succeed?', 'Show the errors from the last hour', 'List preview deployments for this branch'],
  },
  {
    kind: 'stripe-hosted',
    label: 'Stripe',
    blurb: 'Customers, invoices, payments and refunds, through Stripe’s own server.',
    transport: 'http',
    url: 'https://mcp.stripe.com',
    fields: [],
    sampleTools: ['list_customers', 'list_invoices', 'retrieve_balance', 'create_refund', 'create_payment_link'],
    category: 'payments',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'core',
    money: true,
    examples: ['What did we refund last week?', 'List unpaid invoices', 'What is the balance?'],
  },
  {
    kind: 'slack',
    label: 'Slack',
    blurb: 'Post to channels and read recent history.',
    transport: 'http',
    fields: [
      { key: 'workspace', label: 'Workspace', placeholder: 'northwind', secret: false, required: true },
      { key: 'bot_token', label: 'Bot token', placeholder: 'xoxb-...', secret: true, required: true },
    ],
    sampleTools: ['post_message', 'list_channels', 'read_history'],
    category: 'messaging',
    auth: 'token',
    status: 'available',
    useCases: ['operations', 'support', 'engineering', 'sales'],
    risk: 'messages',
    tier: 'core',
    examples: ['Summarise #launch since Monday', 'Post the release notes in #general', 'Find the pricing thread'],
  },
  {
    kind: 'apollo',
    label: 'Apollo.io',
    blurb:
      'Search Apollo’s people and companies, enrich contacts and save them to Apollo, through Apollo’s own server. ' +
      'Lobstack asks for search, enrichment and contact access only: no sending email, no buying domains or ' +
      'mailboxes. Enrichment uses your Apollo credits.',
    transport: 'http',
    url: 'https://mcp.apollo.io/mcp',
    fields: [],
    sampleTools: ['apollo_search_people', 'apollo_search_organizations', 'apollo_enrich_person', 'apollo_enrich_organization', 'apollo_create_contacts'],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'reads',
    tier: 'standard',
    scopes: [
      'read_user_profile',
      'mixed_people_api_search',
      'mixed_companies_search',
      'organizations_search',
      'people_match',
      'people_bulk_match',
      'organizations_enrich',
      'organizations_bulk_enrich',
      'organizations_job_posting',
      'contacts_search',
      'contact_read',
      'contact_write',
      'contact_update',
      'api_usage_stats_read',
      'credit_usage_stats_read',
    ],
    examples: ['Find heads of marketing at Series B fintechs in New York', 'Enrich these emails with job titles and companies', 'Save these five people as contacts in Apollo'],
  },  {
    kind: 'clay',
    label: 'Clay',
    blurb:
      'Find companies and people and enrich them with Clay’s data providers, through Clay’s own server (clay.com). ' +
      'Every lookup spends your Clay workspace’s credits, at the same rate as inside Clay.',
    transport: 'http',
    url: 'https://api.clay.com/v3/mcp',
    fields: [],
    sampleTools: ['find-and-enrich-company', 'find-and-enrich-contacts-at-company', 'find-and-enrich-list-of-contacts', 'add-contact-data-points', 'get-credits-available'],
    category: 'leads',
    auth: 'signin',
    status: 'available',
    useCases: ['sales'],
    risk: 'writes',
    tier: 'standard',
    examples: ['Find the CEO and CFO of these ten companies, with work emails', 'Enrich Acme with headcount, funding and tech stack', 'How many Clay credits do I have left?'],
  },  {
    kind: 'x402-bazaar',
    label: 'x402 Bazaar',
    blurb:
      'Find pay-per-call APIs that accept x402 payments, in Coinbase’s x402 Bazaar. Open, with nothing to sign in ' +
      'to. An agent can search and check endpoints but cannot pay for or call one: that takes a payment it cannot make.',
    transport: 'http',
    url: 'https://api.cdp.coinbase.com/platform/v2/x402/discovery/mcp',
    fields: [],
    sampleTools: ['search_resources', 'validate_endpoint'],
    category: 'crypto',
    auth: 'none',
    status: 'available',
    useCases: ['finance', 'engineering'],
    risk: 'reads',
    tier: 'specialist',
    examples: ['Find x402 APIs for weather data under a cent a call', 'Is my endpoint set up correctly for the Bazaar?', 'Which paid APIs offer token prices on Base?'],
  },  {
    kind: 'helius',
    label: 'Helius',
    blurb:
      'Solana wallets, tokens, NFTs, transactions and webhooks, from Helius’s APIs. Lobstack runs it with no wallet, ' +
      'so it cannot sign, send, stake or buy a plan. Calls use your Helius plan’s credits.',
    transport: 'stdio',
    package: 'helius-mcp',
    fields: [
      {
        key: 'apiKey',
        label: 'API key',
        placeholder: 'Your Helius API key',
        secret: true,
        required: true,
        help: 'Encrypted on this computer, never in the workspace database.',
        link: { url: 'https://dashboard.helius.dev', label: 'Helius dashboard' },
      },
      {
        key: 'devnet',
        label: 'Devnet',
        input: 'toggle',
        secret: false,
        required: false,
        help: 'Off, it reads Solana mainnet. On, devnet.',
      },
    ],
    sampleTools: ['heliusWallet', 'heliusAsset', 'heliusTransaction', 'heliusChain', 'heliusKnowledge'],
    category: 'crypto',
    auth: 'token',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'specialist',
    money: true,
    examples: ['What tokens and NFTs does this Solana wallet hold?', 'Explain what happened in this transaction', 'Show this wallet’s last ten transfers'],
  },  {
    kind: 'mercury',
    label: 'Mercury',
    blurb:
      'Your Mercury bank accounts, transactions, recipients and statements, through Mercury’s own server. ' +
      'Read-only: Lobstack asks Mercury for read access only, so an agent cannot send money or change anything.',
    transport: 'http',
    url: 'https://mcp.mercury.com/mcp',
    fields: [],
    sampleTools: ['load_account', 'load_transaction', 'load_recipient', 'load_account_statement', 'load_accounts_card'],
    category: 'banking',
    auth: 'signin',
    status: 'available',
    useCases: ['finance'],
    risk: 'money',
    tier: 'standard',
    scopes: ['read', 'offline_access'],
    money: true,
    examples: ['What is our balance across all accounts?', 'List card spend over $1,000 this month', 'Who did we pay most last quarter?'],
  },  {
    kind: 'stdio-mcp',
    label: 'Custom tool (command on this computer)',
    blurb:
      'Run a server on this machine by its command line. Hundreds are published for services ' +
      'that are not in the list above.',
    custom: true,
    transport: 'stdio',
    fields: [
      { key: 'command', label: 'Command', placeholder: 'npx', secret: false, required: true },
      { key: 'args', label: 'Arguments', placeholder: '-y my-mcp-server', secret: false, required: false },
    ],
    sampleTools: [],
    category: 'other',
    auth: 'local',
    status: 'available',
    useCases: ['engineering', 'operations'],
    risk: 'writes',
    tier: 'standard',
    examples: ['Run any published MCP server by its command', 'Use a server that only runs here', 'Try a server you are building'],
  },
];
/* The rest of a real catalogue (fixtures/catalog.ts), so Store looks like the product. */
catalog.push(...MORE_CATALOG.filter((e) => !catalog.some((c) => c.kind === e.kind)));

const routines: Routine[] = [
  /* #ops's daily summary (step 10): made by the channel home's switch, the words core's. */
  {
    id: 'rtn_digest_ops',
    botId: 'bot_ledger',
    name: digestName({ name: '#ops' }),
    instructionMd: digestInstruction({ name: '#ops' }),
    toolAllowlist: [...DIGEST_TOOLS],
    sourceThreadId: null,
    scheduleCron: DIGEST_CRON,
    timezone: 'America/Chicago',
    postChannelId: 'ch_ops',
    catchUp: 'once',
    enabled: true,
    lastRunAt: iso(50 * MIN),
    nextRunAt: iso(-23 * HOUR),
    createdAt: iso(9 * DAY),
  },
  {
    id: 'rtn_sweep',
    botId: 'bot_triage',
    name: 'Overnight inbox sweep',
    instructionMd: [
      'Read everything in support@ since the last run.',
      '',
      'Classify as bug, billing, question or noise. File bugs in Linear with a',
      'reproduction and link duplicates. Answer questions you can answer from the',
      'docs. Escalate refunds and outages to a human without replying.',
      '',
      'Post the summary in this thread as counts, then the escalations in full.',
    ].join('\n'),
    toolAllowlist: ['gmail/search_threads', 'gmail/get_thread', 'linear/create_issue'],
    sourceThreadId: 'th_triage_morning',
    scheduleCron: '30 6 * * 1-5',
    enabled: true,
    lastRunAt: iso(9 * MIN),
    nextRunAt: iso(-1 * (18 * HOUR)),
    createdAt: iso(21 * DAY),
  },
  {
    id: 'rtn_payout',
    botId: 'bot_ledger',
    name: 'Tuesday payout reconciliation',
    instructionMd:
      'Pull the Stripe payout report for the previous day and reconcile it against the ledger. Report the difference in cents. Do not write to the ledger without showing the entry first.',
    toolAllowlist: ['stripe/list_payouts', 'sheets/read_range'],
    sourceThreadId: 'th_ledger_payout',
    scheduleCron: '0 9 * * 2',
    enabled: false,
    lastRunAt: iso(25 * HOUR),
    nextRunAt: null,
    createdAt: iso(35 * DAY),
  },
  ...AUTO_ROUTINES,
];
bindFixtureRoutines(routines);

/*
 * Three skills, because the Skills screen's whole argument is that a skill is
 * a method rather than a credential — and that argument only lands when you can
 * see one that arrived from a folder next to one the product wrote down itself
 * after watching a thread go well.
 */
const skills: Skill[] = [
  {
    id: 'skl_release_notes',
    workspaceId: 'default',
    slug: 'release-notes',
    title: 'Release notes',
    description:
      'Turn a range of merged pull requests into notes written for the reader, not the committer.',
    body: [
      '## When to use this',
      '',
      'A version is about to go out and someone has to say what changed.',
      '',
      '## How',
      '',
      '1. List the merges since the last tag, not the commits.',
      '2. Drop anything the reader cannot observe — refactors, lockfile bumps, CI.',
      '3. Group what is left by what it does for them, and lead with that.',
      '4. Name the breaking changes first, in the imperative, with the migration.',
      '',
      'If a change cannot be described without naming a file, it is probably not',
      'a release note.',
    ].join('\n'),
    version: '1.2.0',
    author: 'Northwind',
    license: 'MIT',
    category: 'writing',
    tags: ['changelog', 'releases'],
    source: 'folder',
    sourcePath: '~/code/northwind/.skills/release-notes',
    sourceThreadId: null,
    currentVersion: 3,
    createdAt: iso(21 * DAY),
    updatedAt: iso(6 * DAY),
  },
  {
    id: 'skl_dep_bump',
    workspaceId: 'default',
    slug: 'dependency-bump',
    title: 'Dependency bump',
    description:
      'Read a lockfile before believing a version bump, and say what the bump does not do.',
    body: [
      '## When to use this',
      '',
      'Someone asks for a package to be moved to a new major.',
      '',
      '## How',
      '',
      '1. Read the lockfile, not the manifest. The manifest is a wish.',
      '2. Check whether a transitive range still pins the old major.',
      '3. If it does, say so plainly and name the install that would resolve it.',
      '4. Change nothing until the answer has been read back.',
    ].join('\n'),
    version: '0.4.0',
    author: 'Northwind',
    license: 'MIT',
    category: 'code',
    tags: ['dependencies', 'review'],
    source: 'thread',
    sourcePath: null,
    sourceThreadId: 'thr_repo',
    currentVersion: 1,
    createdAt: iso(9 * DAY),
    updatedAt: iso(9 * DAY),
  },
  {
    id: 'skl_handover',
    workspaceId: 'default',
    slug: 'handover',
    title: 'Handover',
    description:
      'Write the note that lets the next person start without asking you anything.',
    body: [
      '## When to use this',
      '',
      'A shift, a week, or a piece of work is ending and someone else picks it up.',
      '',
      '## How',
      '',
      '1. State what is true now, not what happened.',
      '2. List what is waiting on somebody, and who.',
      '3. Name the one thing most likely to go wrong next, and where to look.',
      '',
      'Nothing else. A handover that reads like a diary gets skimmed.',
    ].join('\n'),
    version: '2.0.1',
    author: 'Northwind',
    license: 'MIT',
    category: 'writing',
    tags: ['operations'],
    source: 'paste',
    sourcePath: null,
    sourceThreadId: null,
    currentVersion: 1,
    createdAt: iso(34 * DAY),
    updatedAt: iso(2 * DAY),
  },
];

const presence: BotPresence[] = [
  {
    botId: 'bot_repo',
    state: 'needs_you',
    pendingApprovals: 3,
    activeRuns: 0,
    spendMtdUsd: 6.42,
    budgetPaused: false,
  },
  {
    botId: 'bot_triage',
    state: 'working',
    pendingApprovals: 0,
    activeRuns: 1,
    spendMtdUsd: 11.87,
    budgetPaused: false,
  },
  {
    botId: 'bot_ledger',
    state: 'idle',
    pendingApprovals: 0,
    activeRuns: 0,
    /* `?pay=flyio` empties Ledger's month, so the Fly.io card reads "$240 of $500 after this" (fixtures/flyInvoice.ts). */
    spendMtdUsd: flyInvoiceRequested() ? 0 : 0.94,
    /* The AWS invoice it paid this month (fixtures/receipts.ts `seedPaidReceipt`). */
    paidMtdUsd: flyInvoiceRequested() ? 0 : 412,
    budgetPaused: false,
  },
];

const spend: MethodResults['spend.summary'] = {
  workspaceId: workspace.id,
  monthStart: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString(),
  totalUsd: 19.23,
  byBot: [
    { botId: 'bot_triage', botName: 'Inbox Triage', usd: 11.87, runs: 64, requests: 391, sideUsd: 0.04 },
    { botId: 'bot_repo', botName: 'Repo Watcher', usd: 6.42, runs: 28, requests: 173, sideUsd: 0 },
    { botId: 'bot_ledger', botName: 'Ledger', usd: 0.94, runs: 9, requests: 31, sideUsd: 0 },
  ],
  byModel: [
    { model: 'gpt-5.4', usd: 9.11, requests: 212, tokensIn: 2_610_000, tokensOut: 168_000, tokensCached: 530_000, tokensCacheWrite: 0 },
    { model: 'claude-sonnet-5', usd: 7.62, requests: 148, tokensIn: 410_000, tokensOut: 121_000, tokensCached: 9_840_000, tokensCacheWrite: 1_460_000 },
    { model: 'gpt-5.6-luna', usd: 1.64, requests: 201, tokensIn: 6_900_000, tokensOut: 240_000, tokensCached: 0, tokensCacheWrite: 0 },
    { model: 'gemini-3.7-flash', usd: 0.86, requests: 34, tokensIn: 780_000, tokensOut: 41_000, tokensCached: 0, tokensCacheWrite: 0 },
  ],
  chosen: [
    { model: 'auto', usd: 11.35, requests: 372, by: ['gpt-5.4', 'gpt-5.6-luna', 'gemini-3.7-flash'] },
    { model: 'claude-sonnet-5', usd: 7.88, requests: 223, by: ['claude-sonnet-5'] },
  ],
  days: Array.from({ length: new Date().getDate() }, (_, i, n = new Date()) => {
    const share = (k: number): number => 1 + ((k * 7) % 5);
    const all = Array.from({ length: n.getDate() }, (_x, k) => share(k)).reduce((a, b) => a + b, 0);
    return { day: `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`, usd: Math.round((19.23 * share(i) * 100) / all) / 100 };
  }),
  requests: 595,
  basis: { metered: 0, estimated: 595, unpriced: 0, local: 0 },
  incompleteRequests: 3,
  bySource: [{ source: 'router', usd: 0.04, requests: 22 }],
  // Both baselines, and the ceiling one is the larger -- which is the usual
  // shape and the reason this view may never add them together.
  savings: [
    { baselineReason: 'plan_ceiling', baselineModel: 'gpt-5.5', savingsUsd: 7.41 },
    { baselineReason: 'named', baselineModel: 'claude-opus-5', savingsUsd: 1.83 },
  ],
};

/* ------------------------------------------------------------------ */
/* The fake transport                                                  */
/* ------------------------------------------------------------------ */

type AnyHandler = (data: never) => void;

/*
 * One repository, ready, so the repo chip in a thread header and the picker on
 * a bot's profile both have something real to render in a fixtures window. It
 * matches the repository the seeded bot's role already mentions.
 *
 * MUTABLE, and the four write methods below are implemented, because they were
 * not. `repo.list` was the only one the fixture transport answered; add,
 * refresh, remove and detectLocal fell through to unknown-method. That was
 * survivable while repositories were a screen nobody filmed. They are a panel
 * inside a thread now, which is a surface the film and the flow shots walk
 * through -- a dead method there is a recording of a button that does nothing.
 */
const repos: Repo[] = [
  {
    id: 'repo_gateway',
    workspaceId: 'ws_demo',
    name: 'api-gateway',
    kind: 'clone',
    remoteUrl: 'https://github.com/northwind/api-gateway.git',
    defaultBranch: 'main',
    credentialKey: null,
    state: 'ready',
    error: null,
    networkAllow: [...DEFAULT_SHELL_NETWORK_ALLOW],
    lastFetchedAt: '2026-09-21T09:00:00.000Z',
    createdAt: '2026-09-20T09:00:00.000Z',
    updatedAt: '2026-09-21T09:00:00.000Z',
  },
  {
    id: 'repo_agents',
    workspaceId: 'ws_demo',
    name: 'Northwind Agents',
    kind: 'local',
    remoteUrl: 'C:\\Users\\dan\\Code\\northwind-agents',
    defaultBranch: 'main',
    credentialKey: null,
    state: 'ready',
    error: null,
    networkAllow: null,
    lastFetchedAt: '2026-09-21T09:00:00.000Z',
    createdAt: '2026-09-20T10:00:00.000Z',
    updatedAt: '2026-09-21T09:00:00.000Z',
  },
];

/**
 * The daemon log a fixture report carries: the kind of lines a real one has,
 * including the things cleaning exists for, so the dialog shows them cleaned.
 */
const FIXTURE_LOG = [
  '{"t":"2026-09-29T09:58:01.112Z","level":"info","scope":"daemon","msg":"starting","version":"0.9.2","dataDir":"/Users/dana/Library/Application Support/LobstackOS"}',
  '{"t":"2026-09-29T09:58:01.480Z","level":"info","scope":"provider","msg":"engine ready","engine":"lobstack"}',
  '{"t":"2026-09-29T09:58:02.004Z","level":"info","scope":"connector","msg":"stripe started","tools":14}',
  '{"t":"2026-09-29T10:02:17.630Z","level":"info","scope":"run","msg":"run started","runId":"run_ship","bot":"Billing"}',
  // Assembled, so the source holds nothing a secret scanner would stop.
  `{"t":"2026-09-29T10:02:19.201Z","level":"warn","scope":"connector","msg":"stripe refused a call","status":401,"key":"${'rk_' + 'live_' + 'Q7m2'.repeat(6)}"}`,
  '{"t":"2026-09-29T10:02:19.207Z","level":"warn","scope":"connector","msg":"signed in as dana.whitfield@northwind.com"}',
  '{"t":"2026-09-29T10:02:19.415Z","level":"error","scope":"run","msg":"run failed","runId":"run_ship","err":"stripe: 401 restricted key missing rak_read on payouts"}',
];

/**
 * What `?report=fail` makes Send answer, so the failure state can be looked at
 * without a network. Anything else succeeds.
 */
/**
 * The fixtures' live answer to anything without a demo of its own: short,
 * plain, and about the agent's job and what was asked -- a demo of a sales
 * team should not answer in lockfiles. Streamed in these pieces.
 */
export function genericReply(bot: Pick<Bot, 'name' | 'role'>, body: string): string[] {
  const asked = body.replace(/@[\w-]+/g, '').replace(/\s+/g, ' ').trim();
  const first = (asked.split(/(?<=[.!?])\s/)[0] ?? asked).replace(/[?.!]+$/, '').trim();
  const topic = first.length <= 70 ? first : `${first.slice(0, 69).replace(/\s+\S*$/, '')}…`;
  const role = bot.role.split(/[:;,(]|\s[-–—]\s/)[0]!.trim();
  const job = role ? role.charAt(0).toLowerCase() + role.slice(1) : '';
  return [
    topic ? `I had a look at “${topic}”. ` : 'I had a look. ',
    job ? `I checked it against my part of the work (${job}): ` : '',
    'nothing here needs you right now, ',
    'and I’ll say so in this conversation if that changes.\n\n',
    'I haven’t changed anything.',
  ].filter(Boolean);
}

function fixtureReportOutcome(search = globalThis.location?.search ?? ''): 'ok' | 'fail' {
  return new URLSearchParams(search).get('report') === 'fail' ? 'fail' : 'ok';
}


/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

/*
 * Two tables of the kind an agency keeps: a pipeline, and one client's
 * deliverables. Every write goes through the same core checks the daemon's
 * store uses, so a fixture edit that would be refused for real is refused here.
 */
let fixtureSeq = 0;
const fid = (prefix: string): string => `${prefix}_fx${(fixtureSeq += 1)}`;

const tables: DataTable[] = [
  {
    id: 'tbl_leads',
    name: 'Leads',
    description: 'Inbound and referrals, worked weekly',
    columns: [
      { id: 'col_company', name: 'Company', type: 'text', options: [] },
      { id: 'col_contact', name: 'Contact', type: 'email', options: [] },
      { id: 'col_stage', name: 'Stage', type: 'select', options: ['New', 'Contacted', 'Proposal', 'Won', 'Lost'] },
      { id: 'col_value', name: 'Value', type: 'number', options: [] },
      { id: 'col_next', name: 'Next call', type: 'date', options: [] },
      { id: 'col_signed', name: 'Signed', type: 'checkbox', options: [] },
      { id: 'col_site', name: 'Site', type: 'url', options: [] },
    ],
    rowCount: 0,
    createdBy: 'person',
    createdAt: iso(21 * DAY),
    updatedAt: iso(2 * HOUR),
  },
  {
    id: 'tbl_acme',
    name: 'Acme deliverables',
    description: 'What we owe Acme this quarter',
    columns: [
      { id: 'col_item', name: 'Item', type: 'text', options: [] },
      { id: 'col_due', name: 'Due', type: 'date', options: [] },
      { id: 'col_status', name: 'Status', type: 'select', options: ['Todo', 'In progress', 'Done'] },
      { id: 'col_owner', name: 'Owner', type: 'text', options: [] },
    ],
    rowCount: 0,
    createdBy: 'Research',
    createdAt: iso(9 * DAY),
    updatedAt: iso(1 * DAY),
  },
];

const tableRows = new Map<string, TableRow[]>();
{
  const seed = (tableId: string, rows: Array<Record<string, string | number | boolean>>): void => {
    tableRows.set(
      tableId,
      rows.map((cells, i) => ({ id: `row_${tableId}_${i + 1}`, tableId, cells, createdAt: iso((30 - i) * HOUR), updatedAt: iso((30 - i) * HOUR) })),
    );
  };
  seed('tbl_leads', [
    { col_company: 'Hooli', col_contact: 'gavin@hooli.example', col_stage: 'Proposal', col_value: 48000, col_next: '2026-10-02', col_signed: false, col_site: 'https://hooli.example' },
    { col_company: 'Initech', col_contact: 'bill@initech.example', col_stage: 'Won', col_value: 12500, col_signed: true, col_site: 'https://initech.example' },
    { col_company: 'Globex', col_contact: 'hank@globex.example', col_stage: 'Contacted', col_value: 30000, col_next: '2026-10-06' },
    { col_company: 'Umbrella', col_contact: 'ops@umbrella.example', col_stage: 'New', col_value: 8000 },
    { col_company: 'Stark Industries', col_contact: 'pepper@stark.example', col_stage: 'Proposal', col_value: 95000, col_next: '2026-10-01', col_signed: false },
    { col_company: 'Wonka', col_stage: 'Lost', col_value: 4000, col_signed: false },
    { col_company: 'Soylent', col_contact: 'team@soylent.example', col_stage: 'New', col_next: '2026-10-09' },
  ]);
  seed('tbl_acme', [
    { col_item: 'Q3 usage report', col_due: '2026-10-03', col_status: 'In progress', col_owner: 'Research' },
    { col_item: 'Refresh pricing page copy', col_due: '2026-10-10', col_status: 'Todo', col_owner: 'Priya' },
    { col_item: 'Migrate webhooks to v2', col_due: '2026-09-26', col_status: 'Done', col_owner: 'Repo Watcher' },
  ]);
}

const tableAccess: TableAccess[] = [
  { botId: 'bot_triage', tableId: 'tbl_leads', mode: 'write' },
  { botId: 'bot_repo', tableId: 'tbl_leads', mode: 'read' },
  { botId: 'bot_ledger', tableId: 'tbl_acme', mode: 'read' },
];

function fixtureTable(id: string): DataTable {
  const t = tables.find((x) => x.id === id);
  if (!t) throw new TableError('That table no longer exists.');
  return { ...t, rowCount: tableRows.get(id)?.length ?? 0 };
}

/** Runs as the ledger lists them, labelled from their steps like the daemon does. */
function fixtureLedgerRuns(): LedgerRun[] {
  return [...runs]
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
    .map((r) => {
      const priced = steps.filter((st) => st.runId === r.id && st.model);
      return {
        runId: r.id,
        botId: r.botId,
        botName: bots.find((b) => b.id === r.botId)?.name ?? r.botId,
        client: r.client ?? null,
        status: r.status,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        tokensCached: r.tokensCached,
        costUsd: r.costUsd,
        costLabel:
          priced.length === 0
            ? 'none'
            : priced.every((st) => st.costBasis === 'metered')
              ? 'metered'
              : priced.every((st) => st.costBasis === 'local')
                ? 'local'
                : 'estimated',
        steps: steps.filter((st) => st.runId === r.id).length,
        prompt: r.prompt.split('\n')[0] ?? '',
        threadId: r.threadId,
        threadTitle: threads.find((t) => t.id === r.threadId)?.title ?? null,
      };
    });
}

let updatedSkill = false;


export class FixtureTransport implements Transport {
  readonly url = 'fixtures://';
  /** Every payload `report.send` was given, in order. Tests read this. */
  readonly sentReports: ReportPayload[] = [];
  /** How many times anything asked for `report.send`, including refusals. */
  reportSendCalls = 0;

  readonly #events = new Map<string, Set<AnyHandler>>();
  readonly #openHandlers = new Set<() => void>();
  readonly #statusHandlers = new Set<(s: ConnectionStatus) => void>();
  #status: ConnectionStatus = 'connecting';
  #seq = 0;
  #timers: ReturnType<typeof setTimeout>[] = [];

  /** `?team=<template>`: the team started for the footage, and whether its question has been asked. */
  #scene: { scene: TeamScene; channelId: string; played: boolean } | null = null;

  constructor() {
    /* A computer nobody has used: the sample's agents, and what they did, aren't there yet. */
    if (firstRunParam()) {
      for (const list of [bots, channels, threads, messages, runs, steps, approvals, connectors, routines] as unknown[][]) list.length = 0;
      providerState.lobstack.key = '';
      noPlans();
    }
    const scene = teamSceneParam();
    if (scene) {
      /* Start it the way "Start a team" does; a demo channel already called that takes another name. */
      for (const c of channels) if (c.kind === 'channel' && c.name.replace(/^#/, '').toLowerCase() === scene.templateId) c.name = `#${scene.templateId}-leads`;
      const { channel } = this.#createTeam({ templateId: scene.templateId } as MethodParams['team.create']);
      this.#scene = { scene, channelId: channel.id, played: false };
    }
    if (bootParam() === 'slow') return;
    /* `?boot=down`: the background service never answers (the boot screen's failure, for screenshots). */
    if (bootParam() === 'down') {
      setTimeout(() => {
        this.#status = 'failed';
        for (const h of this.#statusHandlers) h('failed');
      }, 0);
      return;
    }
    setTimeout(() => {
      this.#status = 'open';
      for (const h of this.#statusHandlers) h('open');
      for (const h of this.#openHandlers) h();
    }, 0);
  }

  status(): ConnectionStatus {
    return this.#status;
  }

  onOpen(handler: () => void): Unsubscribe {
    this.#openHandlers.add(handler);
    return () => this.#openHandlers.delete(handler);
  }

  onStatus(handler: (s: ConnectionStatus) => void): Unsubscribe {
    this.#statusHandlers.add(handler);
    return () => this.#statusHandlers.delete(handler);
  }

  on<E extends EventName>(event: E, handler: (data: EventPayloads[E]) => void): Unsubscribe {
    let set = this.#events.get(event);
    if (!set) {
      set = new Set();
      this.#events.set(event, set);
    }
    const h = handler as AnyHandler;
    set.add(h);
    return () => {
      set?.delete(h);
    };
  }

  retry(): void {
    /* always up */
  }

  close(): void {
    for (const t of this.#timers) clearTimeout(t);
    this.#timers = [];
  }

  /** The daemon's `skill.addFromLibrary`: idempotent by slug, unknown refused. */
  #addSkillFromLibrary(slug: string): MethodResults['skill.addFromLibrary'] {
    const existing = skills.find((sk) => sk.slug === slug);
    if (existing) return { skill: existing, added: false };
    const starter = starterSkill(slug);
    if (!starter) throw new Error(`There is no skill called "${slug}" in the library.`);
    const parsed = parseSkillFile(starter.file, starter.slug);
    const now = new Date().toISOString();
    const skill: Skill = {
      id: `skl_${slug.replace(/-/g, '_')}`,
      workspaceId: 'default',
      slug: parsed.slug,
      title: parsed.title,
      description: parsed.description,
      body: parsed.body,
      version: parsed.version,
      author: parsed.author,
      license: parsed.license,
      category: parsed.category,
      tags: parsed.tags,
      source: 'starter',
      sourcePath: null,
      sourceThreadId: null,
      currentVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    skills.push(skill);
    this.#emit('skill.updated', { skill });
    return { skill, added: true };
  }

  #emit<E extends EventName>(event: E, data: EventPayloads[E]): void {
    const set = this.#events.get(event);
    if (!set) return;
    for (const h of [...set]) h(data as never);
  }

  #laid(): LaidWorld {
    const world: LaidWorld = { messages, runs, threads, channels, now: () => new Date().toISOString(), later: (ms, fn) => this.#later(ms, fn), emit: (m) => this.#emit('message.updated', { message: { ...m } }) };
    if (asked('jobs')) laidFixture.samples(world);
    return world;
  }

  #later(ms: number, fn: () => void): void {
    this.#timers.push(setTimeout(fn, ms));
  }

  #cancelledSignIns = new Set<string>();
  #signIns = 0;

  /**
   * "Log In with Lobstack", finished by an imaginary browser two seconds in.
   *
   * Long enough for a screenshot or a film to catch the waiting state with its
   * code, short enough that a demo does not stall. Completes the way the daemon
   * does: the key is stored and the engine switched (through the same
   * `#setProvider`, so `provider.changed` fires first), then the result.
   */
  #engineSignIn(): MethodResults['provider.signIn'] {
    // One at a time, joined, as the daemon does it.
    if (providerState.lobstack.signIn) return providerState.lobstack.signIn;
    this.#signIns += 1;
    const claimId = `dev_demo_${this.#signIns}`;
    // `?signin=hold` keeps the sign-in waiting, for a screenshot of the panel.
    const hold = new URLSearchParams(globalThis.location?.search ?? '').get('signin') === 'hold';
    if (!hold) this.#later(2000, () => {
      if (this.#cancelledSignIns.has(claimId)) return;
      providerState.lobstack.signIn = null;
      this.#setProvider({ engine: 'lobstack', apiKey: 'lsk_live_demo_signed_in_7c1e' });
      providerState.lobstack.orgName = 'Northwind';
      this.#emit('provider.signInResult', {
        claimId,
        status: 'ready',
        orgName: 'Northwind',
        credit: { usd: 5, expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString() },
        switched: true,
      });
    });
    const started = {
      claimId,
      url: 'https://www.lobstack.ai/device?claim=demo',
      code: 'K7F-2QD',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    };
    providerState.lobstack.signIn = started;
    this.#later(0, () => this.#emit('provider.signInStarted', started));
    return started;
  }

  // eslint-disable-next-line complexity
  async request<M extends MethodName>(
    method: M,
    params: MethodParams[M],
  ): Promise<MethodResults[M]> {
    await new Promise((r) => setTimeout(r, 24));
    const p = params as Record<string, unknown>;
    const canvas = canvasFixture(method, p, {
      emit: (event, data) => this.#emit(event as EventName, data as never),
      later: (ms, fn) => this.#later(ms, fn),
    });
    if (canvas !== undefined) return canvas as MethodResults[M];
    const out = ((): unknown => {
      switch (method) {
        case 'system.bootstrap':
          if (bootParam() === 'workspace') throw new RequestError('INTERNAL', 'The workspace database could not be opened: it is in use by another copy of Lobstack.');
          return this.#bootstrap();
        case 'system.auth':
          return auth;
        case 'thread.list':
          return threads.filter((t) => t.channelId === p['channelId']);
        case 'thread.get':
          return this.#threadView(String(p['threadId']));
        case 'thread.earlier':
          return { ...this.#threadView(String(p['threadId'])), messages: [], runs: [], steps: [], toolCalls: [], approvals: [], artifacts: [], attachments: [], earlier: 0 };
        case 'thread.create': {
          const thread = this.#createThread(String(p['channelId']), String(p['botId']));
          demoSpaceThread(thread.id, thread.botId, p['spaceId'] as string | undefined);
          this.#emit('spaces.updated', {});
          return thread;
        }
        case 'space.list':
          return demoSpaces(method, p);
        case 'space.save':
        case 'space.close':
        case 'space.reopen': {
          const out = demoSpaces(method, p);
          this.#emit('spaces.updated', {});
          return out;
        }
        case 'thread.archive':
          return { ok: true };
        case 'thread.dismissSkillHint': {
          const id = String(p['threadId']);
          const thread = threads.find((t) => t.id === id) ?? (threads[0] as Thread);
          const dismissed: Thread = { ...thread, skillHintDismissedAt: new Date().toISOString() };
          const at = threads.indexOf(thread);
          if (at >= 0) threads[at] = dismissed;
          return dismissed;
        }
        case 'message.send':
          return this.#send(String(p['threadId']), String(p['body']), p['botId'] as string | undefined);
        case 'run.get':
          return this.#runDetail(String(p['runId']));
        case 'run.interrupt':
          return this.#interrupt(String(p['runId']));
        case 'run.undoPlan':
          return undoFixture.plan(String(p['runId']));
        case 'run.undo':
          return undoFixture.undo(String(p['runId']), p['paths'] as string[] | undefined);
        case 'run.redo':
          return undoFixture.redo(String(p['runId']));
        case 'run.resumeFromStep':
          return this.#resume(String(p['runId']));
        case 'approval.list':
          this.#expireLater();
          return approvals.filter((a) => a.state === 'pending');
        case 'approval.history':
          return approvals
            .filter((a) => a.state !== 'pending')
            .sort(
              (a, b) =>
                Date.parse(b.decidedAt ?? b.createdAt) - Date.parse(a.decidedAt ?? a.createdAt),
            )
            .slice(0, Math.min(500, Math.max(1, Number(p['limit'] ?? 50))));
        case 'approval.decide':
          demoShownDecided(String(p['approvalId']), p['decision'] !== 'deny');
          demoMailDecided(String(p['approvalId']), p['decision'] !== 'deny', p['edited'] as { body?: string } | undefined, (accountId) => this.#emit('mail.changed', { accountId }));
          return this.#decide(
            String(p['approvalId']),
            String(p['decision']) as 'approve_once' | 'approve_for_session' | 'deny',
          );
        case 'repo.list':
          return [...repos, ...demoRepos()];
        case 'repo.add':
          return this.#addRepo(
            String(p['name']),
            String(p['remoteUrl']),
            p['defaultBranch'] as string | undefined,
          );
        case 'repo.probe': {
          /* Anything under a `private` owner reads as private, so the access
             half of the form can be seen without a network. */
          const url = String(p['remoteUrl'] ?? '');
          const hidden = /\/private[-/]/.test(url) && !p['token'] && !p['useConnector'];
          return hidden
            ? { reachable: false, needsAuth: true, defaultBranch: null, message: 'Private, or it doesn’t exist. If it’s private, give Lobstack access below.' }
            : { reachable: true, needsAuth: false, defaultBranch: 'main', message: 'Found it. Default branch: main.' };
        }
        case 'repo.refresh':
          return this.#touchRepo(String(p['repoId']));
        case 'repo.remove':
          return this.#removeRepo(String(p['repoId']));
        case 'repo.detectLocal': {
          /* The daemon reads the folder's own origin. Here the folder is a
             string the picker never produced, so derive a plausible answer from
             its last segment rather than pretending to have read a disk. */
          const leaf =
            String(p['path'] ?? '')
              .split(/[\\/]/)
              .filter(Boolean)
              .pop() ?? 'checkout';
          return {
            name: leaf,
            remoteUrl: `https://github.com/northwind/${leaf}.git`,
            defaultBranch: 'main',
          };
        }
        case 'connector.list':
          return connectors;
        case 'connector.catalog':
          return catalog;
        case 'connector.add':
          return this.#addConnector(String(p['kind']), p['label'] as string | undefined);
        case 'connector.update': {
          const found = connectors.find((c) => c.id === String(p['connectorId']));
          if (!found) throw new Error('That connector has been removed.');
          if (typeof p['label'] === 'string' && p['label'].trim()) found.label = p['label'].trim();
          if (p['config']) found.configJson = JSON.stringify(p['config']);
          found.status = 'ready';
          found.checkOutcome = 'reachable';
          found.statusMessage = 'Connected.';
          found.checkedAt = new Date().toISOString();
          this.#emit('connector.updated', { connector: { ...found } });
          return { ...found };
        }
        case 'connector.remove':
          return { ok: true };
        case 'connector.test':
          return this.#testConnector(String(p['connectorId']));
        case 'skill.list':
          return skills;
        case 'skill.library':
          return skillLibrary(skills.map((sk) => sk.slug));
        case 'skill.addFromLibrary':
          return this.#addSkillFromLibrary(String(p['slug'] ?? ''));
        case 'routine.list':
          return routines;
        case 'trigger.list':
          return triggers;
        case 'trigger.catalog':
          return TRIGGER_CATALOG_INFO;
        case 'trigger.events':
          return triggerEvents[String(p['triggerId'])] ?? [];
        case 'trigger.inboxStatus':
          return { signedIn: true, polling: true, webhookTriggers: 2, lastPollAt: iso(5_000), problem: null };
        case 'trigger.connectorTools':
          return { tools: [{ name: 'search_threads', description: 'Search mail threads' }, { name: 'list_labels', description: 'List labels' }] };
        case 'trigger.test':
          return { outcome: 'ran', runId: 'run_triage', threadId: 'th_triage_morning', message: 'It ran with a sample event. The agent is working in a new conversation.' };
        case 'trigger.rotateUrl':
          return { url: 'https://www.lobstack.ai/api/hooks/inb_console.9Qm2vT7xKc4LwP8sR1yZ' };
        case 'trigger.update': {
          const q = params as MethodParams['trigger.update'];
          const at = triggers.findIndex((t) => t.id === q.triggerId);
          const { triggerId: _id, signingSecret: _s, ...patch } = q;
          const next = { ...triggers[at]!, ...patch } as Trigger;
          triggers[at] = next;
          return next;
        }
        case 'trigger.create': {
          const q = params as MethodParams['trigger.create'];
          const made: Trigger = {
            ...TRIGGER_BASE,
            id: `trg_${Math.random().toString(36).slice(2, 8)}`,
            botId: q.botId,
            name: q.name,
            kind: q.kind ?? 'custom',
            source: q.source ?? 'github',
            instructionMd: q.instructionMd ?? '',
            enabled: q.enabled ?? true,
            config: q.config ?? {},
            filter: (q.filter as Trigger['filter']) ?? { match: 'all', conditions: [] },
            postChannelId: q.postChannelId ?? null,
            maxPerMinute: q.maxPerMinute ?? 6,
            maxPerDay: q.maxPerDay ?? 100,
            inboxId: q.source === 'webhook' ? 'inb_new' : null,
            lastEventAt: null,
            lastRunAt: null,
            createdAt: new Date().toISOString(),
          };
          triggers.push(made);
          return {
            trigger: made,
            secret: '',
            url: q.source === 'webhook' ? 'https://www.lobstack.ai/api/hooks/inb_new.Xr7Kq2mW9vB4sT1nPz8L' : null,
            problem: null,
          };
        }
        case 'routine.create':
          return this.#createRoutine(p as unknown as MethodParams['routine.create']);
        case 'routine.saveFromThread':
          return this.#saveRoutine(String(p['threadId']), String(p['name']));
        case 'routine.update':
          return this.#updateRoutine(String(p['routineId']), p['patch'] as Partial<Routine>);
        case 'routine.run':
          return this.#runRoutine(String(p['routineId']));
        case 'routine.remove':
          this.#removeRoutine(String(p['routineId']));
          return { ok: true };
        case 'bot.create':
          return this.#createBot(p as unknown as MethodParams['bot.create']);
        case 'bot.update':
          return this.#updateBot(String(p['botId']), p['patch'] as Partial<Bot>);
        case 'bot.archive':
          this.#updateBot(String(p['botId']), { archived: true });
          return { ok: true };
        case 'data.holds': {
          const bot = String(p['botId'] ?? '');
          const its = threads.filter((t) => (bot ? t.botId === bot : t.channelId === p['channelId']));
          if (p['spaceId']) return demoSpaceHolds(String(p['spaceId']));
          return { conversations: its.length, messages: its.length * 9, receipts: its.length * 4, files: its.length * 2, notes: bot ? 6 : 0, automations: bot ? 1 : 0, teams: bot ? channels.filter((c) => c.kind === 'channel' && !c.archived && c.memberBotIds.includes(bot)).map((c) => c.name) : [], running: 0, money: 'none' };
        }
        case 'data.delete':
          if (p['spaceId']) {
            demoSpaces('space.delete', { id: p['spaceId'] });
            this.#emit('spaces.updated', {});
            return { ok: true };
          }
          if (p['botId']) this.#updateBot(String(p['botId']), { archived: true });
          else {
            const channel = channels.find((c) => c.id === p['channelId']);
            if (channel) this.#emit('channel.updated', { channel: Object.assign(channel, { archived: true }) });
          }
          fixtureLeft = { agents: fixtureLeft.agents.filter((x) => x.id !== p['botId']), teams: fixtureLeft.teams.filter((x) => x.id !== p['channelId']) };
          return { ok: true };
        case 'data.leftovers':
          return fixtureLeft;
        case 'channel.create':
          return this.#createChannel(
            String(p['name']),
            (p['memberBotIds'] as string[] | undefined) ?? [],
          );
        case 'channel.update':
          return this.#updateChannel(p as MethodParams['channel.update']);
        case 'team.create':
          return this.#createTeam(p as unknown as MethodParams['team.create']);
        case 'channel.setDigest':
          return this.#setDigest(p as unknown as MethodParams['channel.setDigest']);
        case 'channel.overview':
          return this.#channelOverview(String(p['channelId']));
        case 'channel.archive': {
          const channel = channels.find((c) => c.id === p['channelId']);
          if (channel) {
            channel.archived = true;
            // Its daily summary goes with it, as on the daemon (server/channelDigest.ts).
            if (channel.digestRoutineId) this.#removeRoutine(channel.digestRoutineId);
            this.#emit('channel.updated', { channel });
          }
          return { ok: true };
        }
        case 'message.reassign':
          return this.#reassign(String(p['messageId']), String(p['botId']));
        case 'workspace.update':
          return this.#updateWorkspace(p['patch'] as Partial<Workspace>);
        case 'memory.list': {
          const all = this.#memory();
          return { items: p['includeForgotten'] ? all : all.filter((i) => !i.forgottenAt), userAvailable: true };
        }
        case 'memory.create': {
          const scope = p['scope'] as MemoryItem['scope'];
          const scopeId = scope === 'user' ? 'me' : scope === 'workspace' ? workspace.id : String(p['scopeId']);
          const item = this.#memItem(scope, scopeId, String(p['text']), this.#memory().length, { kind: 'person', id: 'owner' });
          if (p['pinned']) item.pinned = true;
          if (p['kind']) item.kind = p['kind'] as MemoryItem['kind'];
          this.#memoryItems!.push(item);
          this.#memEvent(item.id, 'create', null, item.text);
          this.#emit('memory.changed', { scope, scopeId });
          return item;
        }
        case 'memory.update':
        case 'memory.forget':
        case 'memory.restore': {
          const item = this.#memory().find((i) => i.id === p['id'])!;
          const now = new Date().toISOString();
          if (method === 'memory.forget') item.forgottenAt = now;
          if (method === 'memory.restore') item.forgottenAt = null;
          if (typeof p['text'] === 'string') {
            this.#memEvent(item.id, 'edit', item.text, p['text']);
            item.text = p['text'];
          }
          if (typeof p['pinned'] === 'boolean') item.pinned = p['pinned'];
          if (typeof p['kind'] === 'string') item.kind = p['kind'] as MemoryItem['kind'];
          item.updatedAt = now;
          this.#emit('memory.changed', { scope: item.scope, scopeId: item.scopeId });
          return item;
        }
        case 'memory.events': {
          const item = this.#memory().find((i) => i.id === p['id'])!;
          return { item, events: this.#memoryEvents.filter((e) => e.itemId === item.id) };
        }
        case 'memory.export': {
          const out = buildMemoryExport({
            workspaceName: workspace.name,
            exportedAt: new Date().toISOString(),
            items: this.#memory(),
            botName: (id) => bots.find((b) => b.id === id)?.name,
          });
          return { json: out.json, markdown: out.markdown, count: out.count };
        }
        case 'memory.import':
          return { imported: 0, skipped: 0 };
        case 'job.get':
          return fixtureJobs.find((j) => j.id === p['jobId']);
        case 'job.list':
          return p['open'] ? fixtureJobs.filter((j) => !['done', 'discarded', 'cancelled', 'failed'].includes(j.status)) : fixtureJobs;
        case 'job.decidePlan':
        case 'job.review':
        case 'job.cancel': {
          const job = fixtureJobs.find((j) => j.id === p['jobId'])!;
          const action = String(p['action'] ?? 'cancel');
          job.status =
            method === 'job.cancel' || action === 'cancel'
              ? 'cancelled'
              : method === 'job.decidePlan'
                ? 'running'
                : action === 'accept'
                  ? 'done'
                  : action === 'discard'
                    ? 'discarded'
                    : 'planning';
          if (p['plan']) job.plan = p['plan'] as Job['plan'];
          job.updatedAt = new Date().toISOString();
          this.#emit('job.updated', { job });
          return job;
        }
        case 'job.create':
          return fixtureJobs[0];
        case 'history.search': {
          const q = String(p['query'] ?? '').toLowerCase().split(/\s+/).filter((w) => w.length > 2);
          const hits = [];
          for (const m of messages) {
            const id = m.id;
            const body = m.bodyMd;
            const at = q.map((w) => body.toLowerCase().indexOf(w)).find((i) => i >= 0);
            if (at === undefined) continue;
            const thread = threads.find((t) => t.id === m.threadId);
            if (!thread) continue;
            const start = Math.max(0, at - 40);
            hits.push({
              threadId: thread.id, threadTitle: thread.title, channelId: thread.channelId, botId: thread.botId,
              messageId: id, authorKind: m.authorKind, authorId: m.authorId,
              // Matches marked the way the daemon's FTS snippet marks them (store/src/repos/history.ts): the whole word a query word starts.
              snippet: markHits((start > 0 ? '…' : '') + body.slice(start, at + 80), q), at: m.createdAt, decided: Boolean(m.decidedAt), rank: 0,
            });
            if (hits.length >= 8) break;
          }
          return { hits };
        }
        case 'thread.rename': {
          const thread = threads.find((t) => t.id === p['threadId'])!;
          thread.title = String(p['title']);
          this.#emit('thread.updated', { thread });
          return thread;
        }
        case 'thread.export':
          return p['format'] === 'json'
            ? { name: 'conversation.json', mediaType: 'application/json', content: '{"format":"lobstack-conversations","version":1,"conversations":[]}' }
            : { name: 'conversation.md', mediaType: 'text/markdown', content: '# Conversation' };
        case 'astac.about':
        case 'astac.declined':
          return { members: [], declined: null };
        case 'pastRuns.list':
        case 'pastRuns.clear':
          return { kept: 0, bytes: 0, runs: [] };
        case 'history.export':
          return p['format'] === 'markdown'
            ? { name: 'conversations.md', mediaType: 'text/markdown', content: '# Every conversation', count: 0 }
            : { name: 'conversations.json', mediaType: 'application/json', content: '{"format":"lobstack-conversations","version":1,"conversations":[]}', count: 0 };
        case 'alarm.list':
          return { alarms: fixtureAlarms.map((a) => ({ ...a })) };
        case 'alarm.set': {
          this.#seq += 1;
          const alarm: Alarm = { id: `alm_${this.#seq}`, label: String(p['label'] || 'Alarm'), at: String(p['at']), repeat: (p['repeat'] as Alarm['repeat']) ?? 'once', timezone: 'America/Chicago', botId: null, threadId: null, then: null, state: 'set', seen: false, createdAt: new Date().toISOString() };
          fixtureAlarms.push(alarm);
          this.#emit('alarm.changed', { alarms: [...fixtureAlarms] });
          return { ...alarm };
        }
        case 'alarm.stop':
        case 'alarm.seen': {
          const i = fixtureAlarms.findIndex((a) => a.id === p['id']);
          if (i >= 0) fixtureAlarms.splice(i, 1);
          this.#emit('alarm.changed', { alarms: [...fixtureAlarms] });
          return { ok: true };
        }
        case 'alarm.snooze': {
          const a = fixtureAlarms.find((x) => x.id === p['id'])!;
          a.at = new Date(Date.now() + Number(p['minutes']) * MIN).toISOString();
          a.state = 'set';
          this.#emit('alarm.changed', { alarms: [...fixtureAlarms] });
          return { ...a };
        }
        case 'speech.get':
          return structuredClone(fixtureSpeech);
        case 'speech.install': {
          const part = fixtureSpeech[p['part'] as 'voice' | 'ears'];
          if (part.state === 'ready') return structuredClone(fixtureSpeech);
          part.state = 'getting';
          return new Promise((done) => {
            const step = (i: number): void => {
              part.received = Math.round((part.size * i) / 10);
              if (i === 10) part.state = 'ready';
              this.#emit('speech.changed', structuredClone(fixtureSpeech));
              if (i === 10) done(structuredClone(fixtureSpeech));
              else this.#later(400, () => step(i + 1));
            };
            step(0);
          });
        }
        case 'speech.remove':
          fixtureSpeech.voice = { ...fixtureSpeech.voice, state: 'missing', received: 0 };
          return structuredClone(fixtureSpeech);
        case 'relay.make':
          return laidFixture.make(String(p['text']), bots);
        case 'relay.start':
        case 'relay.pause':
        case 'relay.list':
          return laidFixture.call(method, p, this.#laid());
        case 'relay.continue':
        case 'relay.stop': {
          const m = messages.find((x) => x.id === p['messageId']);
          if (!m?.relay) throw new Error('That message has no relay.');
          if (laidFixture.has(m.id)) return laidFixture.call(method, p, this.#laid());
          const relay = m.relay;
          if (method === 'relay.stop') {
            m.relay = {
              ...relay,
              state: 'stopped',
              steps: relay.steps.map((st) => (st.status === 'waiting' ? { ...st, status: 'skipped' } : st)),
            };
          } else {
            const retry = Boolean(p['retry']);
            const failed = relay.steps.findIndex((st) => st.status === 'failed');
            const at = retry && failed >= 0 ? failed : relay.steps.findIndex((st) => st.status === 'waiting');
            m.relay = {
              ...relay,
              state: 'running',
              steps: relay.steps.map((st, i) => (i === at ? { ...st, status: 'working', error: null } : st)),
            };
          }
          this.#emit('message.updated', { message: m });
          return m;
        }
        case 'message.markDecision': {
          const m = messages.find((x) => x.id === p['messageId'])!;
          m.decidedAt = p['decided'] ? new Date().toISOString() : null;
          this.#emit('message.updated', { message: m });
          this.#decisionInBrief(m, Boolean(p['decided']));
          return m;
        }
        case 'channel.setBrief':
          return this.#setBrief(p as unknown as MethodParams['channel.setBrief']);
        case 'bot.memoryPreview': {
          // The same two core functions the daemon uses, so the demo trims
          // exactly as a real workspace would.
          const bot = bots.find((b) => b.id === p['botId']) ?? bots[0]!;
          const fitted = fitMemory(bot.profileMd, workspace.knowledgeMd, workspace.memoryBudgetChars);
          return {
            text: composeMemorySections({ bot, workspace }).join('\n\n'),
            budgetChars: fitted.budgetChars,
            totalChars: fitted.totalChars,
            keptChars: fitted.keptChars,
            omitted: fitted.omitted,
          };
        }
        case 'workspace.list':
          return { workspaces: this.#bootstrap().workspaces, activeId: 'default' };
        /*
         * The fixtures are one workspace pretending to be a screenshot.
         *
         * A second one would mean a second of everything below -- bots,
         * channels, threads, runs -- and these fixtures exist so the UI can be
         * photographed and tested without a daemon, not so it can simulate
         * one. The switcher is therefore real and visible here, and pressing
         * it says what it would have done instead of doing something else.
         */
        case 'workspace.holds':
          return { agents: 2, conversations: 14, receipts: 61, files: 9, running: 0, stuck: null };
        case 'workspace.switch':
        case 'workspace.create':
        case 'workspace.rename':
        case 'workspace.remove':
          throw new Error('Workspaces need a running daemon; this is the fixture demo.');
        case 'spend.summary':
          return spend;
        case 'home.overview':
          return homeOverview();
        case 'connector.signInOptions':
          return { providers: ['github', 'slack', 'notion', 'linear'], relay: 'https://www.lobstack.ai' };
        case 'connector.signIn':
          /* The in-chat setup scene's sign-in finishes after a beat, so its card can be seen to carry on. */
          if (p['kind'] === SETUP_SIGNIN_KIND) {
            const claimId = `sgn_demo_${(this.#seq += 1)}`;
            this.#later(1_400, () => {
              const connector = this.#addConnector(SETUP_SIGNIN_KIND);
              this.#emit('connector.signInResult', { claimId, status: 'done', connectorId: connector.id });
            });
            return {
              claimId,
              url: 'https://mcp.notion.com/authorize?demo=1',
              code: '',
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
              mode: 'mcp',
            };
          }
          // Waits forever: the demo has no relay to finish against.
          return {
            claimId: 'sgn_demo',
            url: `https://www.lobstack.ai/api/oauth/${String(p['kind'])}/start?claim=demo`,
            code: 'K7F-2QD',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            mode: 'relay',
          };
        case 'repo.changes':
          return p['threadId'] === 'th_fastify' ? fixtureChanges : null;
        case 'repo.commit':
          fixtureChanges = {
            ...fixtureChanges,
            uncommitted: false,
            commits: [
              { sha: 'b7e1c2d'.padEnd(40, '0'), subject: String(p['message']), author: 'You', date: new Date().toISOString() },
              ...fixtureChanges.commits,
            ],
          };
          return fixtureChanges;
        case 'repo.push':
          fixtureChanges = { ...fixtureChanges, pushed: 'current' };
          return fixtureChanges;
        case 'repo.merge': {
          const files = fixtureChanges.files.length;
          fixtureChanges = { ...fixtureChanges, files: [], commits: [], additions: 0, deletions: 0, diff: '' };
          return { into: fixtureChanges.baseBranch, folder: 'C:\\Users\\you\\api-gateway', fastForward: true, files, changes: fixtureChanges };
        }
        case 'repo.branches':
          return fixtureBranches(p as MethodParams['repo.branches']);
        case 'repo.tree':
          return fixtureTree(p as MethodParams['repo.tree']);
        case 'repo.file':
          return fixtureFile(p as MethodParams['repo.file']);
        case 'repo.grep':
          return fixtureGrep(p as MethodParams['repo.grep']);
        case 'repo.openPullRequest':
          fixtureChanges = { ...fixtureChanges, pushed: 'current' };
          return { url: 'https://github.com/northwind/api-gateway/pull/412', number: 412, created: true, manual: false };
        case 'artifact.list':
          return libraryList(p as MethodParams['artifact.list']);
        case 'artifact.get':
          return fixtureArtifactDetail(String(p['artifactId']));
        case 'media.preview':
          return fixtureMediaPreview(String(p['url'] ?? ''));
        case 'artifact.saveVersion':
          return (async () => {
            const base = fixtureArtifactDetail(String(p['artifactId'])).artifact;
            const bytes = new TextEncoder().encode(String(p['text'] ?? ''));
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            const sha256 = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
            primeAttachmentBytes(sha256, bytes);
            const series = base.seriesId ?? base.id;
            const top = Math.max(...allFixtureArtifacts().filter((a) => (a.seriesId ?? a.id) === series).map((a) => a.version ?? 1));
            const next: Artifact = { ...base, id: `art_edit_${Date.now()}`, messageId: null, sha256, bytes: bytes.byteLength, createdAt: new Date().toISOString(), seriesId: series, version: top + 1, author: 'person' };
            canvasEdits.push(next);
            this.#emit('artifact.created', { artifact: next });
            return next;
          })();
        case 'taste.list': {
          const botId = (p['botId'] as string | undefined) ?? null;
          const proposals = fixtureTaste.filter((x) => (botId ? x.botId === botId : x.scope === 'user') && x.status !== 'dismissed');
          const kept = this.#memory().filter((i) => i.kind === 'taste' && !i.forgottenAt && (botId ? i.scope === 'bot' && i.scopeId === botId : i.scope === 'user'));
          return { proposals, kept, events: fixtureFeedback.filter((e) => proposals.some((x) => x.evidence.includes(e.id))) };
        }
        case 'taste.keep':
        case 'taste.dismiss': {
          const prop = fixtureTaste.find((x) => x.id === p['proposalId'])!;
          prop.status = method === 'taste.keep' ? 'kept' : 'dismissed';
          prop.decidedAt = new Date().toISOString();
          if (method === 'taste.keep') {
            const item = this.#memItem(prop.scope, prop.botId ?? 'me', `- [pin] ${String(p['text'] ?? prop.text)}`, 97, { kind: 'person', id: 'owner' }, true);
            item.kind = 'taste';
            this.#memory().push(item);
            prop.memoryId = item.id;
            this.#emit('taste.updated', { proposals: [prop] });
            return { proposal: prop, item };
          }
          this.#emit('taste.updated', { proposals: [prop] });
          return prop;
        }
        case 'taste.learn':
          return [];
        case 'bot.scorecard':
          return fixtureScorecard(String(p['botId']));
        case 'metrics.agent':
          return fixtureAgentPerformance({ runs, steps, toolCalls, approvals }, String(p['botId']), now);
        case 'metrics.workspace':
          return fixtureWorkspacePerformance({ runs, steps, toolCalls, approvals }, bots.map((b) => b.id), now);
        case 'improvements.list': {
          const botId = String(p['botId']);
          const mine = fixtureImprovements.filter((i) => i.botId === botId);
          return {
            proposed: mine.filter((i) => i.status === 'proposed'),
            history: mine.filter((i) => i.status !== 'proposed').sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0)),
            links: fixtureImprovementLinks(),
            spentTodayUsd: 0.012,
          };
        }
        case 'improvements.counts': {
          const byBot: Record<string, number> = {};
          for (const i of fixtureImprovements) if (i.status === 'proposed') byBot[i.botId] = (byBot[i.botId] ?? 0) + 1;
          return { byBot, total: Object.values(byBot).reduce((a, n) => a + n, 0) };
        }
        case 'improvements.keep':
        case 'improvements.reject':
        case 'improvements.undo': {
          const imp = fixtureImprovements.find((i) => i.id === p['id'])!;
          const text = typeof p['text'] === 'string' ? p['text'] : undefined;
          imp.status = method === 'improvements.undo' ? 'undone' : method === 'improvements.reject' ? 'rejected' : text && text !== imp.afterText ? 'edited' : 'kept';
          if (text && method === 'improvements.keep') imp.afterText = text;
          if (method !== 'improvements.undo') {
            imp.decidedAt = Date.now();
            imp.decidedBy = 'owner';
            imp.appliedRef = method === 'improvements.keep' ? `mem_${imp.id}` : null;
          }
          this.#emit('improvements.updated', { botId: imp.botId });
          return imp;
        }
        case 'improvements.keepAll': {
          const kept = fixtureImprovements.filter((i) => i.botId === p['botId'] && i.status === 'proposed' && (i.kind === 'lesson' || i.kind === 'memory_add'));
          for (const i of kept) Object.assign(i, { status: 'kept', decidedAt: Date.now(), decidedBy: 'owner', appliedRef: `mem_${i.id}` });
          this.#emit('improvements.updated', { botId: String(p['botId']) });
          return { kept };
        }
        case 'autonomy.list': {
          const mine = fixtureGrants.filter((g) => g.botId === p['botId']);
          const now = Date.now();
          const live = (g: (typeof mine)[number]) => g.revokedAt === null && (g.expiresAt === null || Date.parse(g.expiresAt) > now);
          return { live: mine.filter(live), history: mine.filter((g) => !live(g)) };
        }
        case 'folders.list':
          return fixtureFolderGrants.filter((g) => (!p['botId'] || g.botId === p['botId']) && (p['blocks'] || g.level !== 'none'));
        case 'folders.set': {
          const got = setDemoAccess(String(p['botId']), String(p['path']), p['level'] as FileLevel);
          this.#emit('folders.updated', { botId: String(p['botId']) });
          return got;
        }
        case 'folders.revoke': {
          const i = fixtureFolderGrants.findIndex((g) => g.id === p['id']);
          const [g] = fixtureFolderGrants.splice(i, 1);
          this.#emit('folders.updated', { botId: g!.botId });
          return g;
        }
        case 'permissions.standing':
          return fixtureStanding();
        case 'permissions.askAgain': {
          const id = String(p['id']);
          const removed = fixtureStanding().find((g) => g.id === id);
          if (!removed) throw new RequestError('NOT_FOUND', 'That permission is not here any more.');
          const undo = `undo_${id}`;
          if (removed.kind === 'folder') {
            const i = fixtureFolderGrants.findIndex((g) => standingId.folder(g.id) === id);
            const [g] = fixtureFolderGrants.splice(i, 1);
            fixtureUndos.set(undo, () => fixtureFolderGrants.splice(i, 0, g!));
            this.#emit('folders.updated', { botId: removed.botId });
          } else {
            const g = fixtureGrants.find((x) => standingId.earned(x.id) === id)!;
            Object.assign(g, { revokedAt: new Date().toISOString(), revokedReason: 'revoked' });
            fixtureUndos.set(undo, () => Object.assign(g, { revokedAt: null, revokedReason: null }));
            this.#emit('autonomy.updated', { botId: g.botId });
          }
          return { removed, undo };
        }
        case 'permissions.undoAskAgain': {
          const undo = String(p['undo']);
          const put = fixtureUndos.get(undo);
          if (!put) throw new RequestError('NOT_FOUND', 'It is too late to undo that.');
          fixtureUndos.delete(undo);
          put();
          return fixtureStanding().find((g) => `undo_${g.id}` === undo)!;
        }
        case 'outsideAccess.get':
          return fixtureOutsideAccess(String(p['botId']));
        case 'outsideAccess.create': {
          const key = `lsa_${'x'.repeat(39)}demo`;
          fixtureOutsideKeys.set(String(p['botId']), { hint: 'demo', createdAt: new Date().toISOString() });
          return { ...fixtureOutsideAccess(String(p['botId'])), key };
        }
        case 'outsideAccess.revoke':
          fixtureOutsideKeys.delete(String(p['botId']));
          return fixtureOutsideAccess(String(p['botId']));
        case 'runtimes.setup': {
          const outcome = fixtureRuntimeSetup(String(p['runtime']), p['action'] as 'check' | 'install' | 'sign_in');
          const i = models.findIndex((m) => m.id === p['runtime']);
          const now = OUTSIDE_AGENT_MODELS.find((m) => m.id === p['runtime']);
          if (i >= 0 && now) models[i] = now;
          return { ...outcome, models: models.map((m) => ({ ...m })) };
        }
        case 'outsideAgents.consents.list':
          return fixtureOutsideConsents.map((c) => ({ ...c }));
        case 'outsideAgents.consents.forget': {
          const i = fixtureOutsideConsents.findIndex((c) => c.id === p['id']);
          if (i >= 0) fixtureOutsideConsents.splice(i, 1);
          return fixtureOutsideConsents.map((c) => ({ ...c }));
        }
        case 'autonomy.revoke': {
          const g = fixtureGrants.find((x) => x.id === p['grantId'])!;
          Object.assign(g, { revokedAt: new Date().toISOString(), revokedReason: 'revoked' });
          this.#emit('autonomy.updated', { botId: g.botId });
          return g;
        }
        case 'improvements.test': {
          const imp = fixtureImprovements.find((i) => i.id === p['id'])!;
          imp.replay = { better: 2, of: 3, costUsd: 0.033, reportId: `rpl_fx_${imp.id}` };
          this.#emit('improvements.updated', { botId: imp.botId });
          return imp;
        }
        case 'improvements.review':
          return { proposed: 0, skipped: 'Nothing new since it last looked back.' };
        case 'skill.versions': {
          const sk = skills.find((x) => x.id === p['skillId']);
          return { versions: sk ? fixtureSkillVersions(sk) : [] };
        }
        case 'skill.diff': {
          const sk = skills.find((x) => x.id === p['skillId']);
          return { diff: sk ? fixtureSkillDiff(sk, Number(p['a']), Number(p['b'])) : '' };
        }
        case 'skill.restore': {
          const sk = skills.find((x) => x.id === p['skillId']);
          if (!sk) throw new Error('That skill is not here.');
          const old = fixtureSkillVersions(sk).find((v) => v.n === Number(p['n']));
          const n = (sk.currentVersion ?? 1) + 1;
          if (old) Object.assign(sk, { body: old.body, currentVersion: n });
          return { skill: { ...sk }, version: { ...fixtureSkillVersions(sk)[0]!, source: 'restore' } };
        }
        case 'replay.run':
        case 'replay.get':
          return fixtureReplay(String(p['botId'] ?? 'bot_fx'), (p['change'] as never) ?? { kind: 'memory', scope: 'bot', scopeId: null, text: '' });
        case 'replay.list':
          return { reports: [] };
        case 'replay.budget':
          return { budgetUsd: 0.05, spentUsd: 0.012, leftUsd: 0.038 };
        case 'feedback.thumb':
          return { id: `fbk_${Date.now()}`, kind: p['up'] ? 'thumb_up' : 'thumb_down', botId: null, messageId: (p['messageId'] as string) ?? null, artifactId: (p['artifactId'] as string) ?? null, jobId: null, text: '', createdAt: new Date().toISOString(), readAt: null };
        case 'artifact.taste': {
          const a = fixtureArtifactDetail(String(p['artifactId']));
          return this.#memory().filter((i) => i.kind === 'taste' && !i.forgottenAt && ((i.scope === 'bot' && i.scopeId === a.botId) || i.scope === 'user') && i.createdAt <= a.artifact.createdAt);
        }
        /*
         * The terminal, pretended: a shell that echoes and answers a few
         * commands, and a Bots tab with one finished and one running command.
         * Enough to see the panel, not a shell.
         */
        case 'terminal.list':
          return { available: true, terminals: [...FIXTURE_TERMS.values()].map((t) => ({ ...t.info, scrollback: t.screen })) };
        case 'terminal.open': {
          const botId = typeof p['botId'] === 'string' ? (p['botId'] as string) : null;
          const bot = botId ? bots.find((b) => b.id === botId) : undefined;
          const id = `term_fx${FIXTURE_TERMS.size + 1}`;
          const cwd = bot ? `C:\\Users\\you\\Lobstack\\work\\${bot.id}\\api-gateway` : 'C:\\Users\\you';
          const info = { terminalId: id, title: bot ? `${bot.name} · api-gateway` : 'powershell', cwd, shell: 'powershell.exe', botId, threadId: (p['threadId'] as string) ?? null, createdAt: new Date().toISOString(), exited: false, exitCode: null };
          const prompt = `\x1b[32mPS\x1b[0m ${cwd}> `;
          const t = { info, screen: `Windows PowerShell\r\n\r\n${prompt}`, line: '', prompt };
          FIXTURE_TERMS.set(id, t);
          this.#emit('terminal.opened', { terminal: info });
          this.#later(30, () => this.#emit('terminal.data', { terminalId: id, data: t.screen }));
          return info;
        }
        case 'terminal.input': {
          const t = FIXTURE_TERMS.get(String(p['terminalId']));
          if (!t) return { ok: true };
          let out = '';
          for (const ch of String(p['data'])) {
            if (ch === '\r') {
              const cmd = t.line.trim();
              t.line = '';
              out += '\r\n' + (FIXTURE_ANSWERS[cmd] ?? (cmd ? `${cmd}: (this is the demo shell)\r\n` : '')) + t.prompt;
            } else if (ch === '\u007f') {
              if (t.line) {
                t.line = t.line.slice(0, -1);
                out += '\b \b';
              }
            } else {
              t.line += ch;
              out += ch;
            }
          }
          t.screen += out;
          this.#emit('terminal.data', { terminalId: t.info.terminalId, data: out });
          return { ok: true };
        }
        case 'terminal.resize':
          return { ok: true };
        case 'terminal.close': {
          const id = String(p['terminalId']);
          FIXTURE_TERMS.delete(id);
          this.#emit('terminal.closed', { terminalId: id });
          return { ok: true };
        }
        case 'files.places':
        case 'files.list':
        case 'files.preview':
        case 'files.search':
        case 'files.newFolder':
        case 'files.rename':
        case 'files.move':
        case 'files.read':
        case 'files.stat':
        case 'files.find':
        case 'files.recent':
        case 'files.add':
        case 'files.copy':
        case 'files.save':
        case 'files.letter':
        case 'files.versions':
        case 'files.restoreVersion':
        case 'files.compress':
        case 'files.extract':
        case 'files.openOutside':
        case 'files.trash':
        case 'trash.list':
        case 'trash.restore':
        case 'trash.empty':
          return demoFiles(method, p as Record<string, string>);
        case 'models.view':
        case 'models.set':
        case 'models.order':
        case 'models.refresh':
        case 'models.runOn':
        case 'models.search':
        case 'models.catalog':
        case 'models.offers':
        case 'models.sellerKey':
        case 'plan.start':
        case 'plan.cancel':
        case 'plan.paste':
        case 'plan.finish':
        case 'plan.key':
        case 'plan.logout':
          return demoModels(method, p, { bots: bots.filter((b) => !b.archived), step: (x) => this.#emit('plan.step', x), changed: () => this.#emit('models.changed', {}) });
        case 'machine.state':
        case 'machine.networks':
        case 'machine.join':
        case 'machine.set':
        case 'machine.power':
        case 'machine.openSettings':
        case 'machine.load':
        case 'machine.end':
        case 'machine.storage':
        case 'agents.paused':
        case 'agents.pause':
        case 'money.rates':
        case 'lock.state':
        case 'lock.lock':
        case 'lock.unlock':
        case 'lock.setPin':
        case 'lock.forgot':
        case 'money.get':
        case 'money.create':
        case 'money.freeze':
        case 'money.approved':
        case 'money.approve':
        case 'money.unapprove':
        case 'store.services':
        case 'astac.check':
        case 'astacRules.get':
        case 'astacRules.write':
        case 'astacRules.look':
        case 'astacRules.set':
        case 'astacRules.remove':
        case 'local.detect':
        case 'local.pull':
        case 'local.pullStop':
        case 'local.remove':
        case 'local.pulls':
        case 'money.spending':
        case 'money.limit':
        case 'money.plan':
        case 'money.send':
        case 'store.ratings':
        case 'store.astac':
        case 'store.myRating':
        case 'machine.networkDo':
        case 'store.rate':
          return demoComputer(method, p, {
            emit: (event, data) => this.#emit(event, data),
            approvals: approvals.filter((a) => a.state === 'pending').length,
            working: runs.filter((r) => r.status === 'running').length,
            agents: bots.map((b) => ({ id: b.id, name: b.name, address: fixtureWallets.get(b.id)?.address ?? null })),
          });
        case 'machine.about':
        case 'machine.rename':
        case 'machine.screens':
        case 'machine.screen':
        case 'machine.screenMode':
        case 'machine.audio':
        case 'machine.setAudio':
        case 'machine.energy':
        case 'machine.setEnergy':
        case 'machine.bluetooth':
        case 'machine.bluetoothDo':
        case 'machine.network':
        case 'machine.ping':
        case 'machine.vpn':
        case 'machine.printers':
        case 'machine.printer':
        case 'machine.findPrinters':
        case 'machine.addPrinter':
        case 'machine.scan':
        case 'machine.saveScan':
        case 'machine.scanPage':
        case 'machine.people':
        case 'machine.ease':
        case 'machine.setEase':
        case 'backup.state':
        case 'backup.set':
        case 'backup.now':
        case 'backup.look':
        case 'backup.open':
        case 'backup.put':
        case 'backup.diff':
        case 'backup.back':
        case 'backup.words':
        case 'backup.adopt':
          if (method === 'backup.words' && !samplePin(p['pin'])) throw new Error('That PIN isn’t right. 4 tries left before a short wait');
          return demoSettings(method, p, (event, data) => this.#emit(event, data));
        case 'print.make':
        case 'print.asked':
        case 'print.side':
        case 'print.save':
        case 'print.send':
          return demoPrint(method, p, prints, approvals);
        case 'setup.state':
        case 'setup.done':
        case 'machine.switchPerson':
        case 'machine.screenOff':
        case 'local.offer':
        case 'local.get':
        case 'local.drop':
        case 'move.state':
        case 'move.start':
        case 'move.agree':
        case 'move.stop':
        case 'move.file':
          return demoFirstRun(method, p, (event, data) => this.#emit(event, data));
        case 'privacy.report':
        case 'privacy.set':
          return demoPrivacy(
            method === 'privacy.set' ? p['modelsStayHere'] === true : null,
            bots.filter((b) => !b.archived).map((b) => ({ id: b.id, notes: this.#memory().filter((m) => m.scope === 'bot' && m.scopeId === b.id && !m.forgottenAt).length })),
            runs,
          );
        case 'skill.updates':
          return { updates: updatedSkill ? [] : skills.slice(0, 1).map((k) => ({ skillId: k.id, slug: k.slug, title: k.title, changedHere: false, added: 6, removed: 2 })) };
        case 'skill.updateFromLibrary':
          updatedSkill = true;
          return { skill: skills.find((k) => k.id === p['skillId']) };
        case 'mail.accounts':
        case 'mail.test':
        case 'mail.add':
        case 'mail.password':
        case 'mail.remove':
        case 'mail.folders':
        case 'mail.list':
        case 'mail.thread':
        case 'mail.read':
        case 'mail.flag':
        case 'mail.move':
        case 'mail.send':
        case 'mail.draft':
        case 'mail.saveAttachment':
        case 'mail.picture':
        case 'mail.people':
        case 'mail.write':
        case 'mail.rules':
        case 'mail.ruleTry':
        case 'mail.ruleSave':
        case 'mail.ruleDelete':
          for (const a of demoLetters()) {
            approvals.push(a);
            setTimeout(() => this.#emit('approval.requested', { approval: a }), 0);
          }
          return demoMail(method, p as Record<string, unknown>, (accountId) => this.#emit('mail.changed', { accountId }));
        case 'shown.list':
        case 'shown.counts':
        case 'shown.try':
        case 'shown.now':
        case 'shown.save':
        case 'shown.set':
        case 'shown.remove':
        case 'shown.back':
          return demoShown(method, p as Record<string, unknown>, {
            name: (id) => bots.find((b) => b.id === id)?.name ?? 'It',
            ask: (approval) => {
              approvals.push(approval);
              this.#emit('approval.requested', { approval });
            },
            tell: (event) => this.#emit('shown.changed', event),
            mail: (accountId) => this.#emit('mail.changed', { accountId }),
          });
        case 'calendar.list':
        case 'calendar.events':
        case 'calendar.save':
        case 'calendar.delete':
        case 'calendar.undo':
        case 'calendar.add':
        case 'calendar.change':
        case 'calendar.remove':
        case 'calendar.addAccount':
        case 'calendar.removeAccount':
        case 'calendar.addLink':
        case 'calendar.refresh':
        case 'calendar.tell':
        case 'calendar.busy':
          for (const a of demoCalendarAsks()) {
            approvals.push(a);
            setTimeout(() => this.#emit('approval.requested', { approval: a }), 0);
          }
          return demoCalendar(method, p as Record<string, unknown>, () => this.#emit('calendar.changed', {}));
        case 'notes.list':
        case 'notes.tell':
        case 'notes.answer':
        case 'notes.act':
        case 'notes.line':
        case 'notes.change':
        case 'notes.save':
        case 'notes.send': {
          const got = demoNotes(method, p as Record<string, unknown>, (id) => bots.find((b) => b.id === id)?.name ?? 'An agent', () => this.#emit('calendar.changed', {}));
          for (const a of demoLetters()) {
            approvals.push(a);
            setTimeout(() => this.#emit('approval.requested', { approval: a }), 0);
          }
          return got;
        }
        case 'terminal.botHistory':
          return FIXTURE_BOT_FEED;
        case 'code.astacCheck':
        case 'code.astacInstall':
        case 'code.astacTest':
        case 'code.astacTry':
        case 'code.before':
        case 'code.branch':
        case 'code.branches':
        case 'code.clashes':
        case 'code.clone':
        case 'code.commit':
        case 'code.discard':
        case 'code.fetch':
        case 'code.files':
        case 'code.github':
        case 'code.handOver':
        case 'code.list':
        case 'code.log':
        case 'code.make':
        case 'code.mergePr':
        case 'code.move':
        case 'code.newProject':
        case 'code.open':
        case 'code.openFolder':
        case 'code.openPr':
        case 'code.packages':
        case 'code.pr':
        case 'code.projects':
        case 'code.proposals':
        case 'code.publish':
        case 'code.pull':
        case 'code.push':
        case 'code.read':
        case 'code.replace':
        case 'code.save':
        case 'code.search':
        case 'code.sessions':
        case 'code.settle':
        case 'code.stage':
        case 'code.stale':
        case 'code.status':
        case 'code.stopMerge':
        case 'code.run':
        case 'code.switch':
        case 'code.track':
        case 'code.uncommit':
        case 'code.ways':
          return demoCode(method, p, [...repos, ...demoRepos()], (id) => threads.find((t) => t.id === id));
        case 'web.agents':
        case 'web.next':
        case 'web.view':
        case 'web.open':
        case 'web.tab':
        case 'web.reopen':
        case 'web.go':
        case 'web.step':
        case 'web.zoom':
        case 'web.input':
        case 'web.point':
        case 'web.copy':
        case 'web.find':
        case 'web.answer':
        case 'web.save':
        case 'web.download':
        case 'web.mark':
        case 'web.history':
        case 'web.forget':
        case 'web.set':
        case 'web.held':
        case 'web.retry':
        case 'web.agentDownload':
        case 'web.permit':
        case 'web.logins':
        case 'web.fill':
        case 'web.keep':
        case 'web.apps':
        case 'web.app':
          return demoWeb(method, p, bots.filter((b) => /^ledger$/i.test(b.name)).map((b) => b.id), savedLogins());
        case 'browser.field':
          return { kind: null, asking: false };
        case 'browser.fill':
          return { ok: false, text: 'That page has no log-in form for this login' };
        case 'browser.watch': {
          /* A demo browser: the revenue chart, as if a bot had it open. */
          const botId = String(p['botId']);
          void attachmentBytes('4a862857acbab3f3bf1bb4ba4ab0695a018a9fc1dc932cb3fbb63c49b8b18b77')
            .then((bytes) => {
              let bin = '';
              for (const b of bytes) bin += String.fromCharCode(b);
              this.#emit('browser.state', { botId, control: 'bot', url: 'https://dashboard.example.com/q3', running: true });
              this.#emit('browser.frame', { botId, frame: { data: btoa(bin), w: 1200, h: 800, url: 'https://dashboard.example.com/q3', title: 'Q3 revenue · Dashboard' } });
            })
            .catch(() => undefined);
          return { ok: true };
        }
        case 'browser.unwatch':
        case 'browser.view':
          return { ok: true };
        case 'computer.status':
          return { supported: true, platform: 'darwin', halted: fixtureHalted };
        case 'computer.stop':
          fixtureHalted = true;
          this.#emit('computer.state', { halted: true, active: false });
          return { stopped: 0 };
        case 'computer.resume':
          fixtureHalted = false;
          this.#emit('computer.state', { halted: false, active: false });
          return { ok: true };
        case 'computer.audit':
          return FIXTURE_AUDIT;
        case 'wallet.get':
          return walletView(String(p['botId']));
        case 'wallet.create':
          return createWallet(String(p['botId']));
        case 'wallet.setRules': {
          const botId = String(p['botId']);
          const wallet = fixtureWallets.get(botId);
          if (!wallet) throw new RequestError('NOT_FOUND', 'This agent has no wallet yet.');
          wallet.rules = cleanSpendingRules(p['rules']);
          return walletView(botId);
        }
        case 'browser.control':
          this.#emit('browser.state', { botId: String(p['botId']), control: p['action'] === 'takeover' ? 'person' : 'bot', url: 'https://dashboard.example.com/q3', running: true });
          return { ok: true };
        case 'browser.input':
          return { ok: true };
        case 'message.reroute': {
          const m = messages.find((x) => x.id === p['messageId']);
          if (!m) throw new RequestError('NOT_FOUND', 'That message is not there to reroute.');
          const before = m.route ?? { intent: 'chat' as const, confidence: 1, source: 'default' as const, reason: 'A conversation' };
          const intent = p['intent'] as 'chat' | 'delegate' | 'create';
          m.route = {
            intent,
            ...(intent === 'create' ? { kind: p['kind'] as NonNullable<Message['route']>['kind'] } : {}),
            confidence: 1,
            source: 'person',
            reason: 'You changed it',
            previous: { intent: before.intent, ...(before.kind ? { kind: before.kind } : {}), source: before.source },
          };
          this.#emit('message.updated', { message: m });
          return { message: m, botMessage: null };
        }
        case 'artifact.requestChange': {
          const d = fixtureArtifactDetail(String(p['artifactId']));
          return { messageId: 'msg_fixture_change', runId: 'run_fixture_change', botId: d.botId };
        }
        case 'artifact.compare': {
          const from = fixtureArtifactDetail(String(p['fromId'])).artifact;
          const to = fixtureArtifactDetail(String(p['toId'])).artifact;
          const text = async (a: Artifact): Promise<string> => new TextDecoder().decode(await attachmentBytes(a.sha256));
          return Promise.all([text(from), text(to)]).then(([before, after]) => {
            const diff = unifiedDiff({ path: to.name, before, after });
            return { diff, from, to, identical: diff === '' };
          });
        }
        /* Web search keys and human-check notes (Settings › Engine, Home › Needs you). Nothing saved in the demo. */
        case 'search.get':
        case 'search.set': {
          if (method === 'search.set') fixtureSearch[p['provider'] as 'brave' | 'tavily'] = String(p['apiKey'] ?? '').slice(-4);
          const say = (last: string): { hasKey: boolean; keyHint: string } => ({ hasKey: last !== '', keyHint: last && `••••${last}` });
          return { brave: say(fixtureSearch.brave), tavily: say(fixtureSearch.tavily), lobstack: { signedIn: true } };
        }
        case 'browser.checkNotes':
          return [];
        case 'browser.dismissCheckNote':
        case 'browser.continueHelp':
          return { ok: false };
        case 'provider.get':
          return providerView();
        case 'provider.set':
          return this.#setProvider(p as unknown as MethodParams['provider.set']);
        case 'provider.test':
          return { provider: providerView(), auth: providerAuth(), models };
        case 'provider.balance': {
          // A Developer plan a third of the way through its month, with a top-up.
          const n = new Date();
          const resetsAt = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 1)).toISOString();
          return {
            balance: providerState.lobstack.key
              ? { welcome: null, weekly: null, included: { usd: 10, usedUsd: 3.2, resetsAt }, creditUsd: 25, topUps: true }
              : null,
          };
        }
        case 'provider.signIn':
          return this.#engineSignIn();
        case 'provider.signInCancel': {
          const claimId = String(p['claimId']);
          if (providerState.lobstack.signIn?.claimId === claimId) {
            this.#cancelledSignIns.add(claimId);
            providerState.lobstack.signIn = null;
            this.#later(0, () => this.#emit('provider.signInResult', { claimId, status: 'cancelled' }));
          }
          return { ok: true };
        }
        case 'report.prepare': {
          const ctx = params as MethodParams['report.prepare'];
          const clean = (t: string): string => redactForReport(t, { home: '/Users/dana' });
          return {
            base: {
              appVersion: '0.9.2',
              os: 'darwin 24.1.0 arm64',
              engine: providerState.engine,
              kind: ctx.kind,
              what: clean(ctx.what),
              message: clean(ctx.message),
              stack: ctx.stack ? clean(ctx.stack) : null,
              log: FIXTURE_LOG.map(clean),
            },
            canSend: true,
          };
        }
        case 'report.send': {
          this.reportSendCalls += 1;
          if (fixtureReportOutcome() === 'fail') {
            throw new Error('Could not reach www.lobstack.ai (fetch failed).');
          }
          const { payload } = params as MethodParams['report.send'];
          this.sentReports.push(payload);
          return { id: '5f0c2a1e-7b3d-4c8e-9a61-2d4e8f1b3c70' };
        }
        case 'report.dismissCrash':
          return { ok: true };
        case 'firstAnswer.get':
          return fixtureFirstAnswer();
        case 'firstAnswer.share': {
          firstAnswerShare.on = (params as MethodParams['firstAnswer.share']).on;
          firstAnswerShare.asked = true;
          if (firstAnswerShare.on && !firstAnswerShare.sentAt && fixtureFirstAnswer().seconds !== null) {
            firstAnswerShare.sentAt = new Date().toISOString();
          }
          return fixtureFirstAnswer();
        }
        /* Help make Lobstack cheaper (Settings › Memory). `?nexShare=on` starts it on, with rows shared. */
        case 'nexShare.get':
          return nexShareView(fixtureNexShare, Boolean(providerState.lobstack.key));
        case 'nexShare.set':
          fixtureNexShare.on = (params as MethodParams['nexShare.set']).on;
          if (!fixtureNexShare.on) fixtureNexShare.waiting = 0;
          return nexShareView(fixtureNexShare, Boolean(providerState.lobstack.key));
        case 'agentRecords.get':
        case 'agentRecords.set':
          if (method === 'agentRecords.set') fixtureAgentRecordsOn = (params as MethodParams['agentRecords.set']).on;
          return { on: fixtureAgentRecordsOn, signedIn: Boolean(providerState.lobstack.key), waiting: 0, lastSentAt: null, problem: null };
        case 'nexShare.delete':
          fixtureNexShare.on = false;
          fixtureNexShare.waiting = 0;
          fixtureNexShare.shared = [];
          return { ...nexShareView(fixtureNexShare, Boolean(providerState.lobstack.key)), deleted: true };
        case 'provider.signOut':
          providerState.lobstack.key = '';
          providerState.lobstack.orgName = '';
          auth = providerAuth();
          this.#emit('provider.changed', { engine: providerState.engine, auth });
          this.#emit('account.changed', fixtureAccount());
          return { provider: providerView(), auth, models };
        /* Accounts and devices: this Mac, an iPhone and a Windows PC. `?devices=offline` shows the offline state. */
        case 'account.get':
          return fixtureAccount();
        /* Lobstack Cloud. `?cloud=soon` is a person it is not open to, `plan` one whose plan doesn't have it, `out` one who is logged out; `have`, `capped` and `broken` have one. */
        case 'cloud.get':
          return fixtureCloudView();
        case 'cloud.create': {
          const { name } = params as MethodParams['cloud.create'];
          fixtureCloud.computer = { id: 'cloud_1', name: name.trim(), address: 'quiet-otter-48213.lobstack.cloud', state: 'new', paused: null };
          globalThis.setTimeout(() => {
            if (fixtureCloud.computer) fixtureCloud.computer = { ...fixtureCloud.computer, state: 'awake' };
          }, 7_000);
          return fixtureCloudView();
        }
        case 'devices.list':
          if (!providerState.lobstack.key) return { status: 'signed-out', devices: [] };
          if (fixtureDevicesOffline) return { status: 'offline', devices: [] };
          return { status: 'ready', devices: fixtureDevices.map((d) => ({ ...d })) };
        case 'devices.rename': {
          const { id, name } = params as MethodParams['devices.rename'];
          const device = fixtureDevices.find((d) => d.id === id);
          if (!device) throw new Error('That device is not on your account any more.');
          device.name = name.trim();
          return { device: { ...device } };
        }
        case 'devices.revoke': {
          const { id } = params as MethodParams['devices.revoke'];
          const device = fixtureDevices.find((d) => d.id === id);
          if (!device) throw new Error('That device is not on your account any more.');
          fixtureDevices = fixtureDevices.filter((d) => d.id !== id);
          if (!device.current) return { ok: true, signedOut: false };
          providerState.lobstack.key = '';
          providerState.lobstack.orgName = '';
          auth = providerAuth();
          this.#emit('provider.changed', { engine: providerState.engine, auth });
          this.#emit('account.changed', fixtureAccount());
          return { ok: true, signedOut: true };
        }
        case 'provider.forgetKey': {
          const { vendor } = params as MethodParams['provider.forgetKey'];
          providerState.byok.keys[vendor] = '';
          auth = providerAuth();
          this.#emit('provider.changed', { engine: providerState.engine, auth });
          return { provider: providerView(), auth, models };
        }
        /* Approve from your phone: a pretend pairing that always works. */
        case 'phone.status':
          phoneState = { ...phoneState, notifications: fixturePush() };
          return phoneState;
        case 'phone.pair':
          phoneState = {
            ...phoneState,
            pairing: {
              step: 'waiting',
              pairingId: 'pr_fixture00000001',
              url: 'https://www.lobstack.ai/approve/pair#p=pr_fixture00000001&s=fixture&k=fixture',
              expiresAt: new Date(Date.now() + RELAY_PAIRING_TTL_MS).toISOString(),
              shortCode: 'K7F2-QD9M',
            },
          };
          // A pretend phone types the code a few seconds later, so the
          // compare-and-Pair step can be seen too.
          setTimeout(() => {
            if (phoneState.pairing?.step !== 'waiting') return;
            phoneState = {
              ...phoneState,
              pairing: { step: 'confirm', pairingId: 'pr_fixture00000001', label: 'iPhone', code: 'K7F-3QX', expiresAt: phoneState.pairing.expiresAt },
            };
            this.#emit('phone.updated', { phone: phoneState });
          }, 4000);
          return phoneState;
        case 'phone.pairConfirm':
        case 'phone.pairCancel':
          phoneState = {
            ...phoneState,
            pairing: null,
            phones:
              method === 'phone.pairConfirm'
                ? [...phoneState.phones, { phoneId: 'ph_fixture00000001', label: 'iPhone', pairedAt: new Date().toISOString(), push: 'on' }]
                : phoneState.phones,
          };
          return phoneState;
        case 'phone.remove': {
          const id = (params as MethodParams['phone.remove']).phoneId;
          phoneState = { ...phoneState, phones: phoneState.phones.filter((x) => x.phoneId !== id) };
          return phoneState;
        }
        case 'phone.setWindow':
          phoneState = { ...phoneState, window: (params as MethodParams['phone.setWindow']).window };
          return phoneState;
        /* Telegram: a pretend bot, and a pretend person who sends the code a few seconds later. */
        case 'phone.telegramConnect': {
          const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
          phoneState = {
            ...phoneState,
            telegram: {
              bot: '@lobstack_approvals_bot',
              chat: phoneState.telegram?.chat ?? null,
              pairing: { code: 'K7F2QD9M', link: 'https://t.me/lobstack_approvals_bot?start=K7F2QD9M', expiresAt },
              problem: null,
            },
          };
          setTimeout(() => {
            if (!phoneState.telegram?.pairing) return;
            phoneState = {
              ...phoneState,
              telegram: { ...phoneState.telegram, pairing: null, chat: { name: 'Your private chat with the bot', person: '@dan', pairedAt: new Date().toISOString() } },
            };
            this.#emit('phone.updated', { phone: phoneState });
          }, 4000);
          return phoneState;
        }
        case 'phone.telegramCancel':
          phoneState = { ...phoneState, telegram: { ...(phoneState.telegram ?? { bot: null, chat: null, problem: null }), pairing: null } };
          return phoneState;
        case 'phone.telegramRemove':
          phoneState = { ...phoneState, telegram: { bot: null, chat: null, pairing: null, problem: null } };
          return phoneState;
        /* Not shared. Without this the default `{ ok: true }` became the
           sharing view, and any bot's profile crashed on `items` in the demo. */
        case 'share.available':
          return { workspaces: firstRunParam() ? [{ id: 'sw_sample', name: 'Northwind', team: { id: 'team_sample', name: 'Northwind team', slug: 'northwind' }, role: 'admin', createdBy: 'usr_fixture', items: 11 }] : [] };
        case 'share.add':
          throw new Error('This is a sample, so nothing was brought here.');
        case 'share.status':
          return fixtureShared ? FIXTURE_SHARED_VIEW : EMPTY_SHARING;
        /* Shared receipts (`?shared=1`): a link kept in memory, as the daemon keeps it in a file. */
        case 'receipt.link':
          return { share: fixtureReceiptLinks.get(String(p['runId'])) ?? null };
        case 'share.members':
          return FIXTURE_TEAM;
        case 'share.invite':
          FIXTURE_TEAM.invites.push({ email: String(p['email']), role: String(p['role']), expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() });
          return { email: String(p['email']), emailDelivered: true };
        case 'receipt.share': {
          const runId = String(p['runId']);
          if (!fixtureShared) throw new RequestError('BAD_REQUEST', 'Share this workspace with a team first. A receipt link opens only for people in it.');
          const share = fixtureReceiptLinks.get(runId) ?? {
            runId,
            link: 'https://lobstack.ai/r/7Kq2mVb9TxQe4LsN8wRz1A#k=fixture-key-not-a-real-one-xxxxxxxxxxxxxxx',
            expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          };
          fixtureReceiptLinks.set(runId, share);
          return { share };
        }
        case 'receipt.unshare':
          fixtureReceiptLinks.delete(String(p['runId']));
          return { ok: true };
        case 'run.timeline': {
          const run = runs.find((r) => r.id === String(p['runId']));
          if (!run) throw new RequestError('NOT_FOUND', 'That run no longer exists.');
          const asked = approvals.filter((a) => a.runId === run.id);
          return {
            ...buildRunTimeline({
              run,
              steps: steps.filter((st) => st.runId === run.id),
              toolCalls: toolCalls.filter((tc) => tc.runId === run.id),
              approvals: asked,
              botName: (id) => bots.find((b) => b.id === id)?.name ?? 'A deleted agent',
            }),
            threadTitle: threads.find((t) => t.id === run.threadId)?.title ?? null,
            approvals: asked,
            parts: teamPartsOf(run, runs.filter((r) => r.threadId === run.threadId), messages.filter((m) => m.threadId === run.threadId), (id) => bots.find((b) => b.id === id)?.name ?? 'A deleted agent'),
          };
        }
        case 'runs.ledger': {
          const f = params as MethodParams['runs.ledger'];
          const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
          const all = fixtureLedgerRuns().filter((r) => inLedger(r, { ...f, from: f.from ?? monthStart }));
          const limit = f.limit ?? 500;
          const clients = [...new Set(runs.map((r) => r.client).filter((c): c is string => Boolean(c)))].sort();
          const sum = summarizeLedger(all, { clients });
          return { ...sum, runs: sum.runs.slice(0, limit), truncated: all.length > limit };
        }
        case 'table.list':
          return tables.map((t) => ({ ...fixtureTable(t.id), access: tableAccess.filter((a) => a.tableId === t.id) }));
        case 'table.get': {
          const id = String(p['tableId']);
          return { table: fixtureTable(id), rows: tableRows.get(id) ?? [], access: tableAccess.filter((a) => a.tableId === id) };
        }
        case 'table.create': {
          const q = params as MethodParams['table.create'];
          const t: DataTable = {
            id: fid('tbl'),
            name: q.name.trim(),
            description: q.description ?? '',
            columns: (q.columns ?? []).map((c) => ({ id: fid('col'), name: c.name, type: c.type, options: c.options ?? [] })),
            rowCount: 0,
            createdBy: 'person',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          tables.push(t);
          tableRows.set(t.id, []);
          this.#emit('table.changed', { tableId: t.id });
          return fixtureTable(t.id);
        }
        case 'table.update': {
          const q = params as MethodParams['table.update'];
          const t = tables.find((x) => x.id === q.tableId)!;
          if (q.name !== undefined) t.name = q.name.trim();
          if (q.description !== undefined) t.description = q.description;
          return fixtureTable(t.id);
        }
        case 'table.remove': {
          const id = String(p['tableId']);
          tables.splice(tables.findIndex((x) => x.id === id), 1);
          tableRows.delete(id);
          return { ok: true };
        }
        case 'table.addColumn': {
          const q = params as MethodParams['table.addColumn'];
          const t = tables.find((x) => x.id === q.tableId)!;
          t.columns = [...t.columns, { id: fid('col'), name: q.name.trim(), type: q.type, options: q.options ?? [] }];
          return fixtureTable(t.id);
        }
        case 'table.updateColumn': {
          const q = params as MethodParams['table.updateColumn'];
          const t = tables.find((x) => x.id === q.tableId)!;
          t.columns = t.columns.map((c) =>
            c.id === q.columnId ? { ...c, ...(q.name ? { name: q.name.trim() } : {}), ...(q.options ? { options: q.options } : {}) } : c,
          );
          return fixtureTable(t.id);
        }
        case 'table.removeColumn': {
          const q = params as MethodParams['table.removeColumn'];
          const t = tables.find((x) => x.id === q.tableId)!;
          t.columns = t.columns.filter((c) => c.id !== q.columnId);
          return fixtureTable(t.id);
        }
        case 'table.addRows': {
          const q = params as MethodParams['table.addRows'];
          const t = fixtureTable(q.tableId);
          const now = new Date().toISOString();
          const made = q.rows.map((r) => ({ id: fid('row'), tableId: t.id, cells: coerceCells(t.columns, r), createdAt: now, updatedAt: now }));
          tableRows.set(t.id, [...(tableRows.get(t.id) ?? []), ...made]);
          return { added: made.length, table: fixtureTable(t.id) };
        }
        case 'table.updateRow': {
          const q = params as MethodParams['table.updateRow'];
          const t = fixtureTable(q.tableId);
          const list = tableRows.get(t.id) ?? [];
          const at = list.findIndex((r) => r.id === q.rowId);
          const cells = { ...list[at]!.cells, ...coerceCells(t.columns, q.cells) };
          list[at] = { ...list[at]!, cells, updatedAt: new Date().toISOString() };
          return list[at]!;
        }
        case 'table.removeRows': {
          const q = params as MethodParams['table.removeRows'];
          const before = tableRows.get(q.tableId) ?? [];
          tableRows.set(q.tableId, before.filter((r) => !q.rowIds.includes(r.id)));
          return { removed: before.length - (tableRows.get(q.tableId)?.length ?? 0) };
        }
        case 'table.importCsv': {
          const q = params as MethodParams['table.importCsv'];
          const t = fixtureTable(q.tableId);
          const { rows } = csvToRows(t.columns, q.csv);
          const now = new Date().toISOString();
          tableRows.set(t.id, [...(tableRows.get(t.id) ?? []), ...rows.map((cells) => ({ id: fid('row'), tableId: t.id, cells, createdAt: now, updatedAt: now }))]);
          return { added: rows.length, addedColumns: [] };
        }
        case 'table.exportCsv': {
          const t = fixtureTable(String(p['tableId']));
          return { name: `${t.name}.csv`, csv: tableToCsv(t.columns, tableRows.get(t.id) ?? []) };
        }
        case 'table.setAccess': {
          const q = params as MethodParams['table.setAccess'];
          const at = tableAccess.findIndex((a) => a.tableId === q.tableId && a.botId === q.botId);
          if (at >= 0) tableAccess.splice(at, 1);
          if (q.mode) tableAccess.push({ tableId: q.tableId, botId: q.botId, mode: q.mode });
          return tableAccess.filter((a) => a.tableId === q.tableId);
        }
        default:
          return { ok: true };
      }
    })();
    return out as MethodResults[M];
  }

  /* -------------------------------------------------------------- */

  #bootstrap(): Bootstrap {
    return {
      // Not a literal. A hardcoded 1 here would have made every fixture-driven
      // window fail its own protocol check the moment PROTOCOL_VERSION moved.
      protocolVersion: PROTOCOL_VERSION,
      daemonVersion: 'fixtures',
      inCloud: new URLSearchParams(globalThis.location?.search ?? '').has('oncloud'),
      product: {
        id: productConfig.id,
        displayName: productConfig.displayName,
        shortName: productConfig.shortName,
        tagline: productConfig.tagline,
      },
      workspace,
      // Two of them, so the demo shows what the switcher is for. The second
      // one has an approval waiting in it, which is the state the switcher
      // exists to make visible: work continues where you are not looking.
      workspaces: [
        {
          id: 'default',
          name: workspace.name,
          active: true,
          bots: bots.filter((b) => !b.archived).length,
          pendingApprovals: approvals.filter((a) => a.state === 'pending').length,
          activeRuns: 0,
          createdAt: workspace.createdAt,
        },
        /* The personal demo is a workspace of its own: no company beside it. */
        ...(householdRequested()
          ? []
          : [
              {
                id: 'side-projects',
                name: 'Side Projects',
                active: false,
                bots: 2,
                pendingApprovals: 1,
                activeRuns: 0,
                createdAt: workspace.createdAt,
              },
            ]),
      ],
      activeWorkspaceId: 'default',
      bots: bots.filter((b) => !b.archived),
      channels,
      // Read from the data, as the daemon reads it: the count beside each agent matches Approvals.
      presence: (bots.forEach((b) => this.#presenceChanged(b.id, false)), presence.map((x) => ({ ...x }))),
      connectors,
      skills,
      routines,
      repos: [...repos],
      auth,
      models,
      engine: providerState.engine,
      // `?crash=1` shows the "stopped unexpectedly last time" offer.
      previousCrash:
        new URLSearchParams(globalThis.location?.search ?? '').get('crash') === '1'
          ? {
              at: '2026-09-29T09:57:12.000Z',
              message: "TypeError: Cannot read properties of undefined (reading 'botId')",
              stack: "TypeError: Cannot read properties of undefined (reading 'botId')\n    at Dispatcher.route (~/Applications/Lobstack.app/Contents/Resources/daemon/daemon.mjs:48211:19)",
            }
          : null,
      storage: {
        logFile: '/tmp/harness/logs/daemon.log',
        dataDir: '/Users/you/Library/Application Support/harness',
        dbFile: '/Users/you/Library/Application Support/harness/workspace.db',
        remote: false,
        // A healthy install. The fixture daemon never fails to open storage,
        // so the settings screen renders its happy path here.
        problems: [],
      },
    };
  }

  #threadView(threadId: string): ThreadView {
    const thread = threads.find((t) => t.id === threadId) ?? (threads[0] as Thread);
    const runIds = new Set(runs.filter((r) => r.threadId === thread.id).map((r) => r.id));
    return {
      thread,
      messages: messages.filter((m) => m.threadId === thread.id),
      runs: runs.filter((r) => r.threadId === thread.id),
      // Every run's trace ships with the thread, exactly as the daemon does it,
      // so a fixture session and a live one exercise the same code path.
      steps: steps.filter((s) => runIds.has(s.runId)),
      toolCalls: toolCalls.filter((t) => runIds.has(t.runId)),
      approvals: approvals.filter((a) => a.threadId === thread.id),
      artifacts: DEMO_ARTIFACTS.filter((a) =>
        messages.some((m) => m.id === a.messageId && m.threadId === thread.id),
      ),
      attachments: DEMO_ATTACHMENTS.filter((a) =>
        messages.some((m) => m.id === a.messageId && m.threadId === thread.id),
      ),
    };
  }

  #runDetail(runId: string): MethodResults['run.get'] {
    const run = runs.find((r) => r.id === runId) ?? (runs[0] as Run);
    return {
      run,
      steps: steps.filter((s) => s.runId === run.id),
      toolCalls: toolCalls.filter((t) => t.runId === run.id),
    };
  }

  #createThread(channelId: string, botId: string): Thread {
    this.#seq += 1;
    const thread: Thread = {
      id: `th_new_${this.#seq}`,
      channelId,
      /* Untitled until its first message, as the daemon makes it (see `#titleFrom`). */
      title: '',
      runtimeSessionId: null,
      botId,
      status: 'open',
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      skillHintDismissedAt: null,
    };
    threads.push(thread);
    return thread;
  }

  /** Post a message and play a short, plausible run back over the event stream. */
  /**
   * Who answers a message nobody was named in, the way the daemon picks
   * (server/channelPick.ts): sticky, rules, then the lead. No light model here.
   */
  #pick(thread: Thread, body: string): NonNullable<Message['route']>['picked'] | null {
    const channel = channels.find((c) => c.id === thread.channelId);
    if (!channel || channel.kind !== 'channel') return null;
    const members = channel.memberBotIds
      .map((id) => bots.find((b) => b.id === id))
      .filter((b): b is Bot => Boolean(b) && !b!.archived);
    if (members.length < 2) return null;
    const lower = body.toLowerCase();
    if (members.some((b) => lower.includes(`@${b.name.toLowerCase()}`))) return null;
    const pickMembers = members.map((b) => ({
      id: b.id,
      name: b.name,
      role: b.role,
      systemPrompt: b.systemPrompt,
      apps: b.connectorIds.flatMap((id) => {
        const c = connectors.find((x) => x.id === id);
        return c ? [c.kind, c.label] : [];
      }),
    }));
    const history = messages.filter((m) => m.threadId === thread.id && !m.partOf);
    /* As the daemon: a typed "Yes, go ahead" goes to whoever offered; an offer is not an answer to stick to. */
    const accepted = acceptedOffer({ body, history });
    if (accepted && members.some((b) => b.id === accepted.authorId)) return { botId: accepted.authorId, source: 'sticky', why: 'Taking up its offer' };
    const lastBot = [...history].reverse().find((m) => m.authorKind === 'bot' && !m.ask?.offer);
    if (lastBot && members.some((b) => b.id === lastBot.authorId)) {
      const repliesToAsk = history.at(-1)?.id === lastBot.id && Boolean(lastBot.ask);
      if (isFollowUp({ text: body, lastBotId: lastBot.authorId, repliesToAsk, members: pickMembers })) {
        return { botId: lastBot.authorId, source: 'sticky', why: repliesToAsk ? 'Answering its question' : 'Carrying on from its last reply' };
      }
    }
    const rules = pickByRules(body, pickMembers);
    if (rules) return { botId: rules.botId, source: 'rules', why: rules.why };
    const lead = members.find((b) => b.id === channel.leadBotId) ?? members[0]!;
    return { botId: lead.id, source: 'lead', why: channel.leadBotId === lead.id ? 'Leads this channel' : 'First in this channel' };
  }

  #send(threadId: string, body: string, botId?: string): MethodResults['message.send'] {
    const thread = threads.find((t) => t.id === threadId) ?? (threads[0] as Thread);
    /* "Not now" to an agent's offer: recorded, sent to nobody (the daemon's rule, core declinedOffer). */
    const declined = declinedOffer({ body, history: messages.filter((m) => m.threadId === threadId), botId: botId ?? null });
    if (declined) {
      this.#seq += 1;
      const human: Message = {
        id: `msg_h${this.#seq}`,
        threadId,
        authorKind: 'human',
        authorId: 'user',
        bodyMd: body.trim(),
        handoffFromBotId: null,
        askedBotId: null,
        refusal: null,
        parentId: declined.id,
        triggerDepth: 0,
        createdAt: new Date().toISOString(),
      };
      messages.push(human);
      return { message: human, botMessage: null, runId: null, dispatched: [] };
    }
    if (!botId && this.#scene && !this.#scene.played && thread.channelId === this.#scene.channelId) {
      this.#scene.played = true;
      return this.#teamRun(thread, body, this.#scene.scene);
    }
    const picked = botId ? null : this.#pick(thread, body);
    const bot =
      bots.find((b) => b.id === (botId ?? picked?.botId ?? thread.botId)) ?? (bots[0] as Bot);
    this.#seq += 1;
    const n = this.#seq;
    const human: Message = {
      id: `msg_h${n}`,
      threadId,
      authorKind: 'human',
      authorId: 'user',
      bodyMd: body,
      handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
      parentId: null,
      triggerDepth: 0,
      createdAt: new Date().toISOString(),
      ...(picked ? { route: { intent: 'chat' as const, confidence: 1, source: 'default' as const, reason: 'A conversation', botId: bot.id, picked } } : {}),
    };
    messages.push(human);
    this.#titleFrom(thread, body);
    const { reply, run } = this.#reply(threadId, bot, body, n);
    if (human.route) human.route.runId = run.id;

    // `dispatched` is the whole answer now that one message can address several
    // bots; this fixture starts exactly one, so it carries the one entry that
    // `runId` and `botMessage` are the first of.
    return {
      message: human,
      botMessage: { ...reply },
      runId: run.id,
      dispatched: [{ botId: bot.id, runId: run.id, messageId: reply.id }],
    };
  }

  /**
   * One question to a team, played back live (fixtures/team-scene.ts): the
   * lead picks it up, splits it with split_work, each part runs in the same
   * thread `partOf` the lead's message, the lead writes one answer, and the
   * one outside step waits for a yes.
   */
  #teamRun(thread: Thread, body: string, scene: TeamScene): MethodResults['message.send'] {
    const channel = channels.find((c) => c.id === thread.channelId)!;
    const lead = bots.find((b) => b.id === channel.leadBotId) ?? bots.find((b) => b.id === channel.memberBotIds[0])!;
    this.#seq += 1;
    const n = this.#seq;
    const now = () => new Date().toISOString();
    const human: Message = {
      id: `msg_h${n}`, threadId: thread.id, authorKind: 'human', authorId: 'user', bodyMd: body,
      handoffFromBotId: null, askedBotId: null, refusal: null, parentId: null, triggerDepth: 0, createdAt: now(),
      route: { intent: 'chat', confidence: 1, source: 'default', reason: 'A conversation', botId: lead.id, picked: { botId: lead.id, source: 'lead', why: 'Leads this team' } },
    };
    messages.push(human);
    this.#titleFrom(thread, body);
    const reply: Message = {
      id: `msg_b${n}`, threadId: thread.id, authorKind: 'bot', authorId: lead.id, bodyMd: '',
      handoffFromBotId: null, askedBotId: null, refusal: null, parentId: human.id, triggerDepth: 1, createdAt: now(),
    };
    messages.push(reply);
    const mkRun = (id: string, messageId: string, botId: string, prompt: string, initiator: Run['initiator']): Run => ({
      id, messageId, threadId: thread.id, botId, status: 'running', prompt, error: null,
      tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd: 0, startedAt: now(), endedAt: null, routineId: null, initiator,
    });
    const run = mkRun(`run_n${n}`, reply.id, lead.id, body, 'person');
    runs.push(run);
    human.route!.runId = run.id;
    let ord = 0;
    const step = (r: Run, server: string, tool: string, a: unknown, result: unknown, readOnly: boolean, latencyMs: number) => {
      ord += 1;
      const st: Step = {
        id: `stp_n${n}_${ord}`, runId: r.id, ordinal: ord, kind: 'tool', summary: `${server}/${tool}`, model: null,
        tokensIn: 0, tokensOut: 0, tokensCached: 0, costUsd: 0, savingsUsd: null, baselineModel: null, baselineReason: null,
        baselineCostUsd: null, latencyMs, createdAt: now(),
      };
      const call: ToolCall = {
        id: `tc_n${n}_${ord}`, stepId: st.id, runId: r.id, server, tool, argsJson: JSON.stringify(a), resultJson: JSON.stringify(result),
        isReadOnly: readOnly, ok: true, injection: null, createdAt: now(),
      };
      steps.push(st);
      toolCalls.push(call);
      this.#emit('step.created', { step: st, toolCall: call });
    };
    const stream = (m: Message, text: string, from: number, every = 70): number => {
      const words = text.split(/(?<=\s)/);
      const per = 3;
      let at = from;
      for (let i = 0; i < words.length; i += per) {
        const chunk = words.slice(i, i + per).join('');
        this.#later(at, () => {
          m.bodyMd += chunk;
          this.#emit('message.delta', { messageId: m.id, threadId: thread.id, text: chunk });
        });
        at += every;
      }
      return at;
    };
    const finish = (r: Run, m: Message, at: number, cost: number) => this.#later(at, () => {
      r.status = 'done';
      r.endedAt = now();
      r.tokensIn = 6_200; r.tokensOut = 320; r.costUsd = cost;
      this.#emit('run.updated', { run: r });
      this.#emit('message.updated', { message: { ...m } });
      this.#presenceChanged(r.botId);
    });

    this.#later(30, () => {
      this.#emit('message.created', { message: { ...reply } });
      this.#emit('run.updated', { run });
      this.#presenceChanged(lead.id);
    });
    const members = scene.parts.map((p) => ({ p, bot: bots.find((b) => channel.memberBotIds.includes(b.id) && b.name.toLowerCase() === p.agent.toLowerCase()) }));
    this.#later(1_600, () => step(run, 'harness', 'split_work',
      { tasks: members.map(({ p }) => ({ bot: p.agent, task: p.task })) },
      { ok: true, results: members.map(({ p }) => ({ bot: p.agent, ok: true })) }, false, 900));
    let lastDone = 0;
    members.forEach(({ p, bot }, i) => {
      if (!bot) return;
      const pm: Message = {
        id: `msg_b${n}_p${i}`, threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '',
        handoffFromBotId: lead.id, askedBotId: null, refusal: null, parentId: reply.id, partOf: reply.id, triggerDepth: 2, createdAt: now(),
      };
      const pr = mkRun(`run_n${n}_p${i}`, pm.id, bot.id, p.task, 'handoff');
      const start = 2_600 + i * 500;
      this.#later(start, () => {
        messages.push(pm);
        runs.push(pr);
        this.#emit('message.created', { message: { ...pm } });
        this.#emit('run.updated', { run: pr });
        this.#presenceChanged(pr.botId);
      });
      p.calls.forEach((c, k) => this.#later(start + 1_000 + k * 1_700 + i * 400, () => step(pr, c.server, c.tool, c.args, c.result, true, 600)));
      const talk = start + 1_000 + p.calls.length * 1_700 + 1_400 + i * 1_100;
      const end = stream(pm, p.answer, talk, 80);
      finish(pr, pm, end + 200, 0.0081);
      lastDone = Math.max(lastDone, end + 200);
    });
    const answerAt = lastDone + 1_200;
    const answerEnd = stream(reply, scene.answer, answerAt, 95);
    this.#later(answerEnd + 3_800, () => {
      const a = scene.approval;
      const approval: Approval = {
        id: `apr_n${n}`, runId: run.id, threadId: thread.id, botId: lead.id, requestId: `rq_n${n}`, kind: 'mcp',
        intention: a.intention, target: a.target, detail: a.detail,
        detailJson: JSON.stringify({ kind: 'mcp', server: a.server, target: a.target, readOnly: false, canRememberForSession: false }),
        state: 'pending', initiator: 'person', decidedBy: null, rememberRule: null, decidedAt: null, createdAt: now(),
      };
      approvals.push(asTheDaemonDecides(approval));
      run.status = 'awaiting_approval';
      run.tokensIn = 9_800; run.tokensOut = 460; run.costUsd = 0.0214;
      this.#emit('message.updated', { message: { ...reply } });
      this.#emit('run.updated', { run });
      this.#emit('approval.requested', { approval });
      this.#presenceChanged(approval.botId);
    });
    return { message: human, botMessage: { ...reply }, runId: run.id, dispatched: [{ botId: lead.id, runId: run.id, messageId: reply.id }] };
  }

  /**
   * An untitled conversation takes its title from its first message, as the
   * daemon's `maybeTitle` does (orchestrator.ts): the first line, cut at 60.
   */
  #titleFrom(thread: Thread, body: string): void {
    if (thread.title.trim() && thread.title !== 'New thread') return;
    const line = body.split('\n').map((l) => l.trim()).find(Boolean)?.replace(/^[#*>\s-]+/, '').replace(/\s+/g, ' ') ?? '';
    if (!line) return;
    thread.title = line.length <= 60 ? line : `${line.slice(0, 59)}…`;
    this.#emit('thread.updated', { thread: { ...thread } });
  }

  /**
   * Switch: another member answers the person's latest message
   * (`message.reassign`), with the daemon's checks.
   */
  #reassign(messageId: string, botId: string): MethodResults['message.reassign'] {
    const m = messages.find((x) => x.id === messageId);
    if (!m || m.authorKind !== 'human') throw new RequestError('NOT_FOUND', 'That message is not there to switch.');
    const thread = threads.find((t) => t.id === m.threadId);
    const channel = channels.find((c) => c.id === thread?.channelId);
    if (!thread || !channel || channel.kind !== 'channel') throw new RequestError('BAD_REQUEST', 'Only a channel has someone else to switch to.');
    const bot = bots.find((b) => b.id === botId && !b.archived);
    if (!bot || !channel.memberBotIds.includes(botId)) throw new RequestError('BAD_REQUEST', 'That agent is not a member of this channel.');
    const latest = messages.filter((x) => x.threadId === thread.id && x.authorKind === 'human').at(-1);
    if (latest?.id !== m.id) throw new RequestError('CONFLICT', 'Only your latest message can go to someone else. Ask them in a new message.');
    const before = m.route ?? { intent: 'chat' as const, confidence: 1, source: 'default' as const, reason: 'A conversation', botId: thread.botId };
    if ((before.picked?.botId ?? before.botId) === botId) return { message: m, botMessage: null };
    const running = runs.find((r) => r.id === before.runId && (r.status === 'running' || r.status === 'awaiting_approval'));
    if (running) {
      running.status = 'cancelled';
      running.endedAt = new Date().toISOString();
      this.#emit('run.updated', { run: running });
    }
    this.#seq += 1;
    const { reply, run } = this.#reply(thread.id, bot, m.bodyMd, this.#seq);
    m.route = { ...before, botId, runId: run.id, picked: { botId, source: 'person', why: 'You switched it' } };
    this.#emit('message.updated', { message: m });
    return { message: m, botMessage: { ...reply } };
  }

  /** A streamed reply from `bot`, with a short trace, as a mock run produces. */
  /**
   * The bot's presence, recomputed as the daemon does on every change to one
   * of its runs (store.ts `presence()`): waiting on you beats working, which
   * beats at rest. The fixtures used to leave it as seeded, so an agent
   * answering in front of you read as Ready in the sidebar (UX 18).
   */
  #presenceChanged(botId: string, emit = true): void {
    const pending = approvals.filter((a) => a.botId === botId && a.state === 'pending').length;
    const running = runs.filter((r) => r.botId === botId && r.status === 'running').length;
    const active = runs.filter((r) => r.botId === botId && (r.status === 'running' || r.status === 'queued' || r.status === 'awaiting_approval')).length;
    let p = presence.find((x) => x.botId === botId);
    if (!p) {
      p = { botId, state: 'idle', pendingApprovals: 0, activeRuns: 0, spendMtdUsd: 0, budgetPaused: false };
      presence.push(p);
    }
    p.pendingApprovals = pending;
    p.activeRuns = active;
    p.state = pending > 0 ? 'needs_you' : running > 0 ? 'working' : p.state === 'stuck' ? 'stuck' : 'idle';
    if (emit) this.#emit('presence.updated', { presence: presence.map((x) => ({ ...x })) });
  }

  #reply(threadId: string, bot: Bot, body: string, n: number): { reply: Message; run: Run } {
    const reply: Message = {
      id: `msg_b${n}`,
      threadId,
      authorKind: 'bot',
      authorId: bot.id,
      bodyMd: '',
      handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
      parentId: null,
      triggerDepth: 0,
      createdAt: new Date().toISOString(),
    };
    messages.push(reply);

    const run: Run = {
      id: `run_n${n}`,
      messageId: reply.id,
      threadId,
      botId: bot.id,
      status: 'running',
      prompt: body,
      error: null,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      costUsd: 0,
      startedAt: new Date().toISOString(),
      endedAt: null,
      routineId: null,
      initiator: 'person',
    };
    runs.push(run);

    /*
     * Copies, never `reply` itself: the window keeps what it is given, and a
     * delta below both grows `reply.bodyMd` and is appended by the window --
     * handing it the same object said every chunk twice.
     */
    this.#later(30, () => {
      this.#emit('message.created', { message: { ...reply } });
      this.#emit('run.updated', { run });
      this.#presenceChanged(bot.id);
    });

    const step: Step = {
      id: `stp_n${n}`,
      runId: run.id,
      ordinal: 1,
      kind: 'tool',
      summary: 'Look at the current state before answering',
      model: null,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      costUsd: 0,
      savingsUsd: null,
      baselineModel: null,
      baselineReason: null,
      baselineCostUsd: null,
      latencyMs: 240,
      createdAt: new Date().toISOString(),
    };
    const call: ToolCall = {
      id: `tc_n${n}`,
      stepId: step.id,
      runId: run.id,
      server: 'filesystem',
      tool: 'read_file',
      argsJson: JSON.stringify({ path: 'services/api-gateway/package.json' }),
      resultJson: JSON.stringify({ bytes: 1842, ok: true }),
      isReadOnly: true,
      ok: true,
      injection: null,
      createdAt: new Date().toISOString(),
    };
    steps.push(step);
    toolCalls.push(call);
    this.#later(320, () => this.#emit('step.created', { step, toolCall: call }));

    const chunks = genericReply(bot, body);
    chunks.forEach((text, i) => {
      this.#later(600 + i * 260, () => {
        if (run.status === 'cancelled') return;
        reply.bodyMd += text;
        this.#emit('message.delta', { messageId: reply.id, threadId, text });
      });
    });

    const finalStep: Step = {
      id: `stp_n${n}b`,
      runId: run.id,
      ordinal: 2,
      kind: 'message',
      summary: 'Answer the question',
      model: engineModel(bot),
      tokensIn: 9_400,
      tokensOut: 380,
      tokensCached: 22_100,
      costUsd: 0.0272,
      // A live turn on `auto`: the figure is real and the baseline is the plan
      // ceiling, so the trace shows it as a comparison, not as money saved.
      savingsUsd: 0.0431,
      baselineModel: 'gpt-5.5',
      baselineReason: 'plan_ceiling',
      baselineCostUsd: 0.0703,
      latencyMs: 2_100,
      createdAt: new Date().toISOString(),
    };
    steps.push(finalStep);
    this.#later(600 + chunks.length * 260 + 200, () => {
      /* Switched away from (`message.reassign`): it stops where it was. */
      if (run.status === 'cancelled') return;
      this.#emit('step.created', { step: finalStep, toolCall: null });
      run.status = 'done';
      run.endedAt = new Date().toISOString();
      run.tokensIn = 9_400;
      run.tokensOut = 380;
      run.tokensCached = 22_100;
      run.costUsd = 0.0272;
      // A simple question on `auto`: the brief's own example of "why this model".
      run.route = {
        engine: 'lobstack',
        model: 'claude-haiku-4-5',
        requested: 'auto',
        routed: true,
        tier: 'small',
        complexity: 28,
        tools: 0,
        requestId: `req_fx${n}`,
      };
      this.#emit('run.updated', { run });
      this.#emit('message.updated', { message: { ...reply } });
      this.#presenceChanged(bot.id);
    });
    return { reply, run };
  }

  /**
   * One card in the demo runs out of time, so ?fixtures=1 shows what that
   * looks like (UX 20): Counsel's waits EXPIRE_AFTER_MS after the window
   * first lists the approvals, then expires as the daemon's would when its
   * run ends -- and the card says Expired where it was. Only in a real
   * fixtures window: a test's transport never starts the clock.
   */
  #expiryStarted = false;
  #expireLater(): void {
    if (this.#expiryStarted || !fixturesRequested()) return;
    this.#expiryStarted = true;
    this.#later(EXPIRE_AFTER_MS, () => {
      const a = approvals.find((x) => x.id === 'apr_dept_legal' && x.state === 'pending');
      if (!a) return;
      a.state = 'expired';
      a.decidedBy = 'policy';
      a.decidedAt = new Date().toISOString();
      this.#emit('approval.resolved', { approval: { ...a } });
      this.#presenceChanged(a.botId);
    });
  }

  #decide(
    approvalId: string,
    decision: 'approve_once' | 'approve_for_session' | 'deny',
  ): { ok: true } {
    const approval = approvals.find((a) => a.id === approvalId);
    if (approval) {
      approval.state = decision === 'deny' ? 'denied' : 'granted';
      approval.decidedAt = new Date().toISOString();
      if (decision === 'approve_for_session') {
        approval.rememberRule = `${approval.target} for this session`;
        /* What the daemon keeps for a remembered yes (orchestrator `decide`), so Undo has something to take back (UX 20). */
        const folder = approval.kind === 'files' ? folderToAllow(approval.target) : null;
        if (folder && !fixtureFolderGrants.some((g) => g.botId === approval.botId && g.path === folder)) {
          fixtureFolderGrants.push({ id: `fg_fx_${approval.id}`, botId: approval.botId, path: folder, createdAt: approval.decidedAt });
          this.#emit('folders.updated', { botId: approval.botId });
        }
        if (approval.kind === 'login' && approval.target.startsWith('login:')) allowLoginAgent(approval.target.slice('login:'.length), approval.botId);
      }
      this.#emit('approval.resolved', { approval });

      /* An in-chat setup card's yes (fixtures/setup.ts): the run carries on and says so. */
      const after = decision === 'deny' ? undefined : SETUP_CONTINUES[approval.id];
      const said = after ? messages.find((m) => m.id === runs.find((r) => r.id === approval.runId)?.messageId) : undefined;
      if (after && said) {
        this.#later(800, () => {
          said.bodyMd = after;
          this.#emit('message.updated', { message: { ...said } });
        });
      }
      const run = runs.find((r) => r.id === approval.runId);
      if (run) {
        run.status = decision === 'deny' ? 'done' : 'running';
        this.#emit('run.updated', { run });
        this.#later(900, () => {
          run.status = 'done';
          run.endedAt = new Date().toISOString();
          this.#emit('run.updated', { run });
          this.#presenceChanged(approval.botId);
        });
      }
      this.#presenceChanged(approval.botId);
      // A yes is acknowledged by the window itself (the approved toast, or
      // the card's own Approved line), as against the real daemon, which
      // sends no notice for it.
      if (decision === 'deny') {
        this.#emit('notice', { level: 'info', message: 'Denied. The agent was told why and will adapt.' });
      }
    }
    return { ok: true };
  }

  /** Stop, as the daemon does it: the run ends as stopped and stops writing (UX 5). */
  #interrupt(runId: string): { ok: true } {
    const run = runs.find((r) => r.id === runId);
    if (run && (run.status === 'running' || run.status === 'queued' || run.status === 'awaiting_approval')) {
      run.status = 'cancelled';
      run.endedAt = new Date().toISOString();
      this.#emit('run.updated', { run: { ...run } });
    }
    return { ok: true };
  }

  #resume(runId: string): { runId: string } {
    const run = runs.find((r) => r.id === runId);
    if (run) {
      run.status = 'running';
      run.error = null;
      run.endedAt = null;
      this.#emit('run.updated', { run });
      this.#later(1_200, () => {
        run.status = 'done';
        run.endedAt = new Date().toISOString();
        this.#emit('run.updated', { run });
      });
    }
    this.#emit('notice', { level: 'info', message: 'Resumed from that step.' });
    return { runId };
  }

  /*
   * Add, then finish cloning a beat later.
   *
   * The daemon returns `pending` and clones in the background, emitting
   * `repo.updated` when it lands. Returning `ready` straight away would make
   * the fixtures window the only place the cloning state never appears -- and
   * that state is most of what the panel exists to show.
   */
  #addRepo(name: string, remoteUrl: string, defaultBranch?: string, kind: Repo['kind'] = 'clone'): Repo {
    const now = new Date().toISOString();
    const repo: Repo = {
      id: `repo_${Math.random().toString(36).slice(2, 8)}`,
      workspaceId: 'ws_demo',
      name,
      kind,
      remoteUrl,
      defaultBranch: defaultBranch ?? 'main',
      credentialKey: null,
      state: 'pending',
      error: null,
      networkAllow: [...DEFAULT_SHELL_NETWORK_ALLOW],
      lastFetchedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    repos.push(repo);
    this.#later(400, () => {
      repo.state = 'cloning';
      repo.updatedAt = new Date().toISOString();
      this.#emit('repo.updated', { repo: { ...repo } });
    });
    this.#later(1600, () => {
      repo.state = 'ready';
      repo.lastFetchedAt = new Date().toISOString();
      repo.updatedAt = repo.lastFetchedAt;
      this.#emit('repo.updated', { repo: { ...repo } });
    });
    return { ...repo };
  }

  #touchRepo(repoId: string): Repo | null {
    const repo = repos.find((r) => r.id === repoId);
    if (!repo) return null;
    repo.lastFetchedAt = new Date().toISOString();
    repo.updatedAt = repo.lastFetchedAt;
    repo.state = 'ready';
    repo.error = null;
    this.#emit('repo.updated', { repo: { ...repo } });
    return { ...repo };
  }

  /* Unbinds every bot first, the way the daemon does -- a bot left pointing at
     a repository that is gone would still be offered `shell`. */
  #removeRepo(repoId: string): { ok: true } {
    const i = repos.findIndex((r) => r.id === repoId);
    if (i >= 0) repos.splice(i, 1);
    for (const bot of bots) {
      if (bot.repoId === repoId) {
        bot.repoId = null;
        this.#emit('bot.updated', { bot: { ...bot } });
      }
    }
    return { ok: true };
  }

  #addConnector(kind: string, label?: string): Connector {
    this.#seq += 1;
    const entry = catalog.find((c) => c.kind === kind);
    const connector: Connector = {
      id: `con_new_${this.#seq}`,
      workspaceId: workspace.id,
      kind,
      label: label || entry?.label || kind,
      transport: entry?.transport ?? 'stdio',
      configJson: '{}',
      credentialRef: `keychain:harness/${kind}`,
      status: 'ready',
      statusMessage: 'Saved. Not tested yet.',
      checkOutcome: null,
      checkedAt: null,
      createdAt: new Date().toISOString(),
    };
    connectors.push(connector);
    this.#emit('connector.updated', { connector });
    return connector;
  }

  #testConnector(connectorId: string): MethodResults['connector.test'] {
    const connector = connectors.find((c) => c.id === connectorId);
    if (!connector) return { ok: false, message: 'No such connector.' };
    const ok = connector.status !== 'error';
    // The daemon's deep check reports what the server itself answered, so the
    // fixture does too -- a demo that only ever shows the catalogue's examples
    // would not exercise the distinction the real screen is built around.
    const tools = catalog.find((c) => c.kind === connector.kind)?.sampleTools ?? [];
    connector.statusMessage = ok
      ? `Connected. ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}.`
      : 'The server refused the credentials: token expired (HTTP 401)';
    connector.checkOutcome = ok ? 'reachable' : 'auth_failed';
    connector.checkedAt = new Date().toISOString();
    this.#emit('connector.updated', { connector: { ...connector } });
    return {
      ok,
      message: connector.statusMessage,
      outcome: connector.checkOutcome,
      checkedAt: connector.checkedAt,
      ...(ok ? { tools } : {}),
    };
  }

  #createRoutine(spec: MethodParams['routine.create']): Routine {
    this.#seq += 1;
    const routine: Routine = {
      id: `rtn_new_${this.#seq}`,
      botId: spec.botId,
      name: spec.name,
      instructionMd: spec.instructionMd,
      toolAllowlist: spec.toolAllowlist ?? [],
      sourceThreadId: null,
      scheduleCron: spec.scheduleCron ?? null,
      enabled: true,
      lastRunAt: null,
      nextRunAt: spec.scheduleCron ? iso(-30 * MIN) : null,
      createdAt: new Date().toISOString(),
    };
    routines.push(routine);
    this.#emit('routine.updated', { routine });
    return routine;
  }

  #saveRoutine(threadId: string, name: string): Routine {
    this.#seq += 1;
    const thread = threads.find((t) => t.id === threadId) ?? (threads[0] as Thread);
    const routine: Routine = {
      id: `rtn_new_${this.#seq}`,
      botId: thread.botId,
      name,
      instructionMd:
        'Distilled from this thread. Edit the wording before you put it on a schedule.',
      toolAllowlist: ['github/create_branch', 'filesystem/read_file'],
      sourceThreadId: thread.id,
      scheduleCron: null,
      enabled: false,
      lastRunAt: null,
      nextRunAt: null,
      createdAt: new Date().toISOString(),
    };
    routines.push(routine);
    this.#emit('routine.updated', { routine });
    return routine;
  }

  #updateRoutine(routineId: string, patch: Partial<Routine>): Routine {
    const routine = routines.find((r) => r.id === routineId) ?? (routines[0] as Routine);
    Object.assign(routine, patch);
    this.#emit('routine.updated', { routine });
    return routine;
  }

  #runRoutine(routineId: string): { runId: string } {
    const routine = routines.find((r) => r.id === routineId);
    if (routine) {
      routine.lastRunAt = new Date().toISOString();
      this.#emit('routine.updated', { routine });
      this.#emit('notice', { level: 'info', message: `Started "${routine.name}" now.` });
    }
    return { runId: 'run_triage' };
  }

  #createBot(params: MethodParams['bot.create']): Bot {
    this.#seq += 1;
    const bot: Bot = {
      id: `bot_new_${this.#seq}`,
      workspaceId: workspace.id,
      name: params.name,
      role: params.role,
      systemPrompt: params.systemPrompt,
      profileMd: '',
      modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
      connectorIds: params.connectorIds ?? [],
      skillIds: params.skillIds ?? [],
      approvalPolicy: params.approvalPolicy ?? 'ask_on_write',
      budgetUsd: 20,
      repoId: null,
      billTo: null,
      avatar: params.avatar ?? null,
      archived: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    bots.push(bot);
    channels.push({
      id: `ch_dm_${bot.id}`,
      workspaceId: workspace.id,
      kind: 'dm',
      name: bot.name,
      ...CHANNEL_TEAM_DEFAULTS,
      memberBotIds: [bot.id],
      createdAt: new Date().toISOString(),
      archived: false,
    });
    presence.push({
      botId: bot.id,
      state: 'idle',
      pendingApprovals: 0,
      activeRuns: 0,
      spendMtdUsd: 0,
      budgetPaused: false,
    });
    this.#emit('bot.updated', { bot });
    this.#emit('presence.updated', { presence });
    return bot;
  }

  /**
   * A channel, made the way the daemon makes one.
   *
   * Two details are copied deliberately rather than approximated. The name is
   * trimmed and loses a leading `#`, because that is exactly what `rpc.ts`
   * does, and a fixture that stored `#design` while the daemon stored `design`
   * would hide a display bug until someone ran the real thing. And it emits
   * `channel.updated`, as the daemon does for every write to a channel.
   */
  #createChannel(name: string, memberBotIds: string[]): Channel {
    const clean = name.trim().replace(/^#/, '');
    if (!clean) throw new RequestError('bad_request', 'A channel needs a name.');
    this.#seq += 1;
    const channel: Channel = {
      id: `ch_new_${this.#seq}`,
      workspaceId: workspace.id,
      kind: 'channel',
      name: clean,
      ...CHANNEL_TEAM_DEFAULTS,
      memberBotIds: [...memberBotIds],
      archived: false,
      createdAt: new Date().toISOString(),
    };
    channels.push(channel);
    this.#emit('channel.updated', { channel });
    return channel;
  }

  /**
   * `team.create` with the daemon's rules (server rpc.ts): each agent from its
   * template unless one with that name is here (Finance reuses the demo's
   * Ledger), a deleted name numbered, the starter skills (from the library
   * when missing), no apps; the channel named after the team and made unique,
   * the agents as members, lead first, purpose, starter facts by the person,
   * offers on, and the daily summary when the team says so.
   * The same events: `bot.updated` per new agent, then one `channel.updated`.
   */
  #createTeam(p: MethodParams['team.create']): MethodResults['team.create'] {
    const team = teamTemplate(p.templateId);
    if (!team) throw new RequestError('BAD_REQUEST', 'There is no team like that to start from.');
    const order = [team.lead, ...team.agents.filter((id) => id !== team.lead)];
    const made: Bot[] = [];
    for (const id of order) {
      const t = botTemplate(id);
      if (!t) continue;
      const same = bots.find((b) => !b.archived && b.name.trim().toLowerCase() === t.name.toLowerCase());
      if (same) {
        made.push(same);
        continue;
      }
      let name = t.name;
      for (let n = 2; bots.some((b) => b.name.toLowerCase() === name.toLowerCase()); n += 1) name = `${t.name} ${n}`;
      // The workspace's copy, else from the library, as the daemon does.
      const skillIds = t.skillSlugs
        .map((slug) => skills.find((sk) => sk.slug === slug)?.id ?? (starterSkill(slug) ? this.#addSkillFromLibrary(slug).skill.id : undefined))
        .filter((x): x is string => Boolean(x));
      made.push(
        this.#createBot({
          name,
          role: t.role,
          systemPrompt: t.systemPrompt,
          approvalPolicy: t.approvalPolicy,
          ...(skillIds.length > 0 ? { skillIds } : {}),
          ...(templateAvatar(t.id) ? { avatar: templateAvatar(t.id)! } : {}),
        }),
      );
    }
    this.#seq += 1;
    const seq = this.#seq;
    let n = 0;
    const at = new Date().toISOString();
    const channel: Channel = {
      id: `ch_new_${seq}`,
      workspaceId: workspace.id,
      kind: 'channel',
      name: freeChannelName(p.name?.trim() || team.name, channels.filter((c) => c.kind === 'channel').map((c) => c.name)),
      ...CHANNEL_TEAM_DEFAULTS,
      memberBotIds: made.map((b) => b.id),
      purpose: team.purpose,
      leadBotId: made[0]?.id ?? null,
      proactive: true,
      plays: playsFor(team, (id) => made.find((b) => b.role === botTemplate(id)?.role || b.name === botTemplate(id)?.name)?.id),
      brief: starterBrief(team.facts, at, () => `brf_team_${seq}_${++n}`),
      archived: false,
      createdAt: at,
    };
    channels.push(channel);
    if (team.digest) return { channel: this.#setDigest({ channelId: channel.id, on: true }), bots: made };
    this.#emit('channel.updated', { channel });
    return { channel, bots: made };
  }

  /** `channel.update` with the daemon's rules: only what is sent changes, and a lead must be a member. */
  #updateChannel(p: MethodParams['channel.update']): Channel {
    const channel = channels.find((c) => c.id === p.channelId);
    if (!channel) throw new RequestError('not_found', `channel not found: ${p.channelId}`);
    const members = p.memberBotIds ?? channel.memberBotIds;
    if (p.leadBotId != null && !members.includes(p.leadBotId)) {
      throw new RequestError('BAD_REQUEST', 'The lead has to be a member of the channel.');
    }
    channel.memberBotIds = [...members];
    if (p.purpose !== undefined) channel.purpose = p.purpose.trim().slice(0, 500);
    if (p.leadBotId !== undefined) channel.leadBotId = p.leadBotId;
    else if (channel.leadBotId && !members.includes(channel.leadBotId)) channel.leadBotId = null;
    if (p.proactive !== undefined) channel.proactive = Boolean(p.proactive);
    if (p.plays !== undefined) channel.plays = p.plays.map((x) => ({ ...x }));
    // The daily summary goes with the lead.
    const digest = routines.find((r) => r.id === channel.digestRoutineId);
    const lead = channel.leadBotId && channel.memberBotIds.includes(channel.leadBotId) ? channel.leadBotId : channel.memberBotIds[0];
    if (digest && lead && digest.botId !== lead) this.#updateRoutine(digest.id, { botId: lead });
    this.#emit('channel.updated', { channel });
    return channel;
  }

  /**
   * `channel.setDigest` with the daemon's rules (server/channelDigest.ts):
   * on = a schedule on the lead, weekdays 9:00, posting here, reading only;
   * off = it is deleted. Twice is once.
   */
  #setDigest(p: MethodParams['channel.setDigest']): Channel {
    const channel = channels.find((c) => c.id === p.channelId);
    if (!channel) throw new RequestError('not_found', `channel not found: ${p.channelId}`);
    if (channel.kind !== 'channel') throw new RequestError('BAD_REQUEST', 'Only a channel has a daily summary, not a direct message.');
    const current = routines.find((r) => r.id === channel.digestRoutineId);
    if (!p.on) {
      if (current) this.#removeRoutine(current.id);
      channel.digestRoutineId = null;
      this.#emit('channel.updated', { channel });
      return channel;
    }
    if (current) return channel;
    const lead = channel.leadBotId && channel.memberBotIds.includes(channel.leadBotId) ? channel.leadBotId : channel.memberBotIds[0];
    if (!lead) throw new RequestError('BAD_REQUEST', 'Add an agent to this team first: the lead writes the summary.');
    const routine = this.#createRoutine({
      botId: lead,
      name: digestName(channel),
      instructionMd: digestInstruction(channel),
      toolAllowlist: [...DIGEST_TOOLS],
      scheduleCron: DIGEST_CRON,
      postChannelId: channel.id,
      ...(p.timezone ? { timezone: p.timezone } : {}),
    });
    Object.assign(routine, { timezone: p.timezone ?? null, postChannelId: channel.id, catchUp: 'once' as const, nextRunAt: iso(-20 * HOUR) });
    channel.digestRoutineId = routine.id;
    this.#emit('channel.updated', { channel });
    return channel;
  }

  /** `routine.remove`: gone for every window, and a channel's summary lets go of it (routineService.ts). */
  #removeRoutine(routineId: string): void {
    const i = routines.findIndex((r) => r.id === routineId);
    if (i >= 0) routines.splice(i, 1);
    this.#emit('routine.removed', { routineId });
    for (const channel of channels) {
      if (channel.digestRoutineId !== routineId) continue;
      channel.digestRoutineId = null;
      this.#emit('channel.updated', { channel });
    }
  }

  /**
   * The channel home's one read, from the fixture rows through core's
   * `channelOverview` -- the same rules the daemon's server/channelOverview.ts
   * applies. #ops has an approval (Repo Watcher's export re-run) and a
   * question (Ledger's month-end "Want me to re-run…?") waiting, Ledger and
   * Inbox Triage at work, Repo Watcher stopped on you and Pipeline free.
   */
  #channelOverview(channelId: string): MethodResults['channel.overview'] {
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) throw new RequestError('not_found', `channel not found: ${channelId}`);
    if (channel.kind !== 'channel') throw new RequestError('BAD_REQUEST', 'Only a channel has a home, not a direct message.');
    const inChannel = threads.filter((t) => t.channelId === channel.id);
    const ids = new Set(inChannel.map((t) => t.id));
    const histories = new Map(inChannel.map((t) => [t.id, messages.filter((m) => m.threadId === t.id)] as const));
    return buildChannelOverview({
      channel,
      memberIds: channel.memberBotIds.filter((id) => bots.some((b) => b.id === id && !b.archived)),
      threads: inChannel,
      histories,
      approvals: approvals.filter((a) => a.state === 'pending' && ids.has(a.threadId)),
      liveRuns: runs.filter((r) => ids.has(r.threadId) && (r.status === 'running' || r.status === 'awaiting_approval')),
      latestStep: (runId) => latestToolStep(steps.filter((s) => s.runId === runId), toolCalls.filter((t) => t.runId === runId)),
    });
  }

  /** `channel.setBrief` with the daemon's rules (core `personBrief`): one line each, no repeats, caps, theirs once touched. */
  #setBrief(p: MethodParams['channel.setBrief']): Channel {
    const channel = channels.find((c) => c.id === p.channelId);
    if (!channel) throw new RequestError('not_found', `channel not found: ${p.channelId}`);
    if (channel.kind !== 'channel') throw new RequestError('BAD_REQUEST', 'Only a channel has a brief, not a direct message.');
    this.#seq += 1;
    const seq = this.#seq;
    let n = 0;
    channel.brief = personBrief(channel.brief, p.brief, new Date().toISOString(), () => `brf_new_${seq}_${++n}`);
    this.#emit('channel.updated', { channel });
    return channel;
  }

  /** "Mark as Decision" in a channel notes it in the brief; unmarking takes it out (server briefTool.ts). */
  #decisionInBrief(m: Message, decided: boolean): void {
    const thread = threads.find((t) => t.id === m.threadId);
    const channel = thread ? channels.find((c) => c.id === thread.channelId) : undefined;
    if (!channel || channel.kind !== 'channel') return;
    const at = new Date().toISOString();
    if (!decided) {
      const next = removeBriefItems(channel.brief, (i, kind) => kind === 'decision' && i.messageId === m.id, at);
      if (next === channel.brief) return;
      channel.brief = next;
    } else {
      if (channel.brief?.decisions.some((d) => d.messageId === m.id)) return;
      this.#seq += 1;
      const r = addBriefItem(channel.brief, { kind: 'decision', text: briefText(m.bodyMd.replace(/[*_`#>]+/g, ' ')), by: 'person', at, id: `brf_new_${this.#seq}`, messageId: m.id });
      if (!r.ok) return;
      channel.brief = r.brief;
    }
    this.#emit('channel.updated', { channel });
  }

  #updateBot(botId: string, patch: Partial<Bot>): Bot {
    const bot = bots.find((b) => b.id === botId) ?? (bots[0] as Bot);
    Object.assign(bot, patch, { updatedAt: new Date().toISOString() });
    this.#emit('bot.updated', { bot });
    return bot;
  }

  #memoryItems: MemoryItem[] | null = null;
  #memoryEvents: MemoryEvent[] = [];

  /** Memory as items, made from the demo's notes the way migration 29 makes them. */
  #memory(): MemoryItem[] {
    if (this.#memoryItems) return this.#memoryItems;
    const items: MemoryItem[] = [];
    const migration = { kind: 'system' as const, id: 'migration' };
    for (const bot of bots) memoryLines(bot.profileMd).forEach((t, i) => items.push(this.#memItem('bot', bot.id, t, i, migration)));
    memoryLines(workspace.knowledgeMd).forEach((t, i) => items.push(this.#memItem('workspace', workspace.id, t, i, migration)));
    const owner = { kind: 'person' as const, id: 'owner' };
    ['Based in Chicago', 'Prefers short answers with the decision first', 'Ink on white for anything visual; no red'].forEach((t, i) =>
      items.push(this.#memItem('user', 'me', t, i, owner, i === 0)),
    );
    /* Kept taste (E7): the Ledger bot's, and one of the person's own. */
    const ledgerTaste = this.#memItem('bot', 'bot_ledger', '- [pin] Lead with the number, then the reason.', 98, owner, true);
    ledgerTaste.kind = 'taste';
    items.push(ledgerTaste);
    const myTaste = this.#memItem('user', 'me', '- [pin] No exclamation marks.', 9, owner, true);
    myTaste.kind = 'taste';
    myTaste.createdAt = '2026-09-20T15:00:00.000Z';
    items.push(myTaste);
    const firstBot = bots[0];
    if (firstBot) {
      const decided = this.#memItem('bot', firstBot.id, '- We decided to price the Pro plan at $49 a month', 99, { kind: 'bot', id: firstBot.id });
      decided.kind = 'decision';
      decided.useCount = 4;
      items.push(decided);
      this.#memEvent(decided.id, 'create', null, decided.text, 'run_demo');
    }
    items.push(...this.#memoryVolume());
    this.#memoryItems = items;
    return items;
  }

  /**
   * Enough memory to need the grouping, the search and the filters: four
   * agents with what they know and what they have done, some of it long, one
   * past job cut mid-word the way builds before 0.11.29 cut them.
   */
  #memoryVolume(): MemoryItem[] {
    const out: MemoryItem[] = [];
    const at = (d: string): string => `2026-${d}T15:00:00.000Z`;
    const add = (botId: string, kind: MemoryItem['kind'], text: string, day: string, extra: Partial<MemoryItem> = {}): void => {
      const by = kind === 'episode' ? { kind: 'bot' as const, id: botId } : { kind: 'person' as const, id: 'owner' };
      const it = this.#memItem('bot', botId, text, 200 + out.length, by);
      Object.assign(it, { kind, createdAt: at(day), updatedAt: at(day), source: kind === 'episode' ? 'episode' : 'edit' }, extra);
      out.push(it);
    };
    const ep = (botId: string, text: string, day: string, useCount = 0): void => add(botId, 'episode', text, day, { useCount });

    add('bot_repo', 'preference', '- Dan wants dependency bumps grouped by risk: patch releases together, anything major on its own branch with a short note on what changed.', '10-02', { useCount: 7 });
    add('bot_repo', 'lesson', '- Run the integration suite before saying a change is safe; the unit tests alone missed the auth regression in October.', '10-19', { useCount: 11 });
    ep('bot_repo', 'Asked to review the pull request that moves sessions to Redis. Read the diff and the load test, flagged that the session TTL was set in two places, and suggested one constant. The person merged it after the fix.', '11-28', 3);
    ep('bot_repo', 'Asked why the nightly staging build failed. Found an expired registry token in the deploy job, opened a pull request rotating it to the vault secret, and noted the old token should be revoked.', '11-21', 1);
    ep('bot_repo', 'Asked for a summary of what shipped this sprint. Listed eleven merged pull requests grouped by area, with the two breaking changes first and links to their migration notes.', '11-14');
    ep('bot_repo', 'Asked to bump the Postgres driver. Opened a branch, ran the full suite, found one query relying on the old timestamp parsing, fixed it in the same pull request, and asked for review from the data team before merging it into the release branch.', '11-07', 2);
    ep('bot_repo', 'Asked to check whether the rate limiter handles bursts. Wrote a small load script, showed that the limiter allowed double the limit for one second after a restart, and opened an issue with the numbers.', '10-30');
    ep('bot_repo', 'Asked to tidy the CHANGELOG before the release. Merged duplicate entries, moved two items to the right version, and kept the wording of each entry as the authors wrote it.', '10-24');

    add('bot_triage', 'preference', '- Refund questions always go to a person, even when the policy answer is obvious.', '09-30', { useCount: 14, pinned: true, text: '- [pin] Refund questions always go to a person, even when the policy answer is obvious.' });
    add('bot_triage', 'fact', '- The status page is the source of truth during an outage; link it rather than guessing a time to fix.', '10-11', { useCount: 5 });
    add('bot_triage', 'lesson', '- Ask for the browser and time zone before anything else when someone cannot log in.', '10-22', { useCount: 9 });
    ep('bot_triage', 'Sorted 38 overnight emails: 21 questions answered from the help docs, 9 bugs filed with steps to reproduce, 6 billing questions passed to finance, and 2 marked as spam.', '12-06', 2);
    ep('bot_triage', 'Asked to draft a reply to a customer upset about a double charge. Wrote a short apology, confirmed the refund was already on its way with the date, and left it for a person to send.', '12-03');
    ep('bot_triage', '[unverified] Read a forum thread reporting slow exports for large workspaces and filed a bug with the three examples from the thread and the times they reported.', '11-29');
    ep('bot_triage', 'Asked for a weekly summary of what customers asked about most. Grouped 140 conversations into seven themes, with exports and log-in trouble at the top, and quoted two typical messages for each theme so the team could see the actual wording customers use, then posted the document to the support channel for the Monday meeting, with a short note on which themes had grown since last week and which had gone quiet.'.slice(0, 400), '11-24', 4);
    ep('bot_triage', 'Asked to find every open ticket about the mobile app. Found 17, merged 5 duplicates, and tagged the rest by device.', '11-17');

    add('bot_ledger', 'decision', '- We decided to book Stripe fees as a separate expense line, not netted against revenue.', '10-05', { useCount: 6 });
    add('bot_ledger', 'preference', '- Show amounts in euros with two decimals and a thin space before the currency sign.', '10-14', { useCount: 2 });
    ep('bot_ledger', 'Reconciled the November payouts: 42 matched, 2 off by the same 0.30 fee, explained as a fee change on the 14th. Showed the two adjusting entries before writing them.', '12-02', 1);
    ep('bot_ledger', 'Asked why October revenue looked low. Found three invoices dated in October but paid in November, and showed revenue both ways so the person could choose.', '11-12');
    ep('bot_ledger', 'Asked to prepare the quarterly VAT summary. Built the table from the ledger, flagged one supplier invoice missing a VAT number, and left the filing itself to the accountant.', '10-28', 2);
    ep('bot_ledger', 'Asked to check the refund total for September. Matched every refund to its original charge and found one refund issued twice, which the person then reversed.', '10-09');

    add('bot_studio', 'preference', '- Brand images are warm, natural light, no text baked into the picture.', '10-07', { useCount: 8, pinned: true, text: '- [pin] Brand images are warm, natural light, no text baked into the picture.' });
    add('bot_studio', 'fact', '- Social posts are square, 1080 by 1080; stories are 1080 by 1920.', '10-07', { useCount: 4 });
    add('bot_studio', 'lesson', '- Show two or three options as small previews before making the full-size version.', '10-26', { useCount: 6 });
    add('bot_studio', 'taste', '- [pin] Muted colours over saturated ones.', '11-02', { pinned: true });
    ep('bot_studio', 'Made four images for the winter newsletter in the brand style, showed small previews first, and made the full-size versions of the two the person picked.', '12-05', 1);
    ep('bot_studio', 'Asked for a six-second loop for the website header. Made two versions from the sunset image, one slower, and posted both so the team could compare them.', '11-26');
    ep('bot_studio', 'Asked to redo the team photos with the same background. Matched the light and the backdrop across seven portraits and kept faces untouched.', '11-19', 2);
    ep('bot_studio', '[unverified] Collected reference images from three design sites for the spring campaign and posted a board with where each one came from.', '11-11');
    ep('bot_studio', 'Asked to make the product shots match the new packaging. Rebuilt the set of twelve with the new label, kept the same angles as the old set so the shop pages would not shift, checked the colour of the label against the printed sample under daylight, and saved the set to the shared folder with a short note on which shots still need a retouch, and asked the person to approve the set before it went live on the shop.'.slice(0, 400), '11-03', 3);
    return out;
  }

  #memItem(scope: MemoryItem['scope'], scopeId: string, text: string, ord: number, by: MemoryItem['createdBy'], pinned = false): MemoryItem {
    const at = '2026-09-24T15:00:00.000Z';
    return {
      id: `mem_demo_${scope}_${scopeId}_${ord}_${Math.random().toString(36).slice(2, 6)}`,
      scope,
      scopeId,
      kind: scope === 'user' ? 'preference' : 'fact',
      text,
      pinned: pinned || /\[pin\]/i.test(text),
      source: by.kind === 'system' ? 'migration' : 'edit',
      sourceRef: null,
      ord,
      createdBy: by,
      createdAt: at,
      updatedAt: at,
      expiresAt: null,
      forgottenAt: null,
      lastUsedAt: null,
      useCount: 0,
    };
  }

  #memEvent(itemId: string, action: MemoryEvent['action'], before: string | null, after: string | null, runId: string | null = null): void {
    this.#memoryEvents.push({ id: `mev_${this.#memoryEvents.length}`, itemId, action, actor: { kind: 'person', id: 'owner' }, runId, before, after, at: new Date().toISOString() });
  }

  #updateWorkspace(patch: Partial<Workspace>): Workspace {
    Object.assign(workspace, patch, { updatedAt: new Date().toISOString() });
    return workspace;
  }

  /**
   * Switch engines the way the daemon does, including the part that bites.
   *
   * An absent `apiKey` leaves the stored one alone; `''` deletes it. Sending
   * the field's value unconditionally therefore destroys a working credential
   * here, silently, exactly as it would in the vault.
   */
  #setProvider(p: MethodParams['provider.set']): ProviderResult {
    // The demo has no model on this computer to switch to.
    if (p.engine === 'local') return { provider: providerView(), auth, models };
    providerState.configured = p.engine;
    providerState.engine = p.engine;
    if (p.engine === 'byok' && p.vendor) providerState.byok.vendor = p.vendor;
    if (typeof p.baseUrl === 'string' && p.engine !== 'copilot') {
      providerState[p.engine].baseUrl = p.baseUrl;
    }
    if (typeof p.apiKey === 'string' && p.engine === 'lobstack') {
      providerState.lobstack.key = p.apiKey;
      providerState.lobstack.orgName = '';
    }
    // The key belongs to the vendor just chosen; the other vendor keeps its own.
    if (typeof p.apiKey === 'string' && p.engine === 'byok') {
      providerState.byok.keys[providerState.byok.vendor] = p.apiKey;
    }
    auth = providerAuth();
    this.#emit('provider.changed', { engine: providerState.engine, auth });
    return { provider: providerView(), auth, models };
  }
}

/** Settings › Phone approvals, pretending: signed in, nothing paired yet. */
let phoneState: PhoneRelayView = {
  available: true,
  reason: null,
  phones: [],
  window: '1h',
  pairing: null,
  notifications: 'unknown',
  out: {},
  telegram: { bot: null, chat: null, pairing: null, problem: null },
};

/** `?push=off` pretends lobstack.ai has no push keys, so Settings says a phone won't buzz. */
function fixturePush(): PhoneRelayView['notifications'] {
  return new URLSearchParams(globalThis.location?.search ?? '').get('push') === 'off' ? 'unavailable' : 'available';
}

let auth: Bootstrap['auth'] = {
  authenticated: true,
  method: 'copilot',
  detail: 'GitHub Copilot, signed in as dan@northwind.com',
};

/** The rate table lives in @harness/core; the fixture does not get its own copy. */
/*
 * `?engine=lobstack|byok|copilot` pretends the daemon is on that engine, so
 * the routing settings can be seen as each engine offers them. The Gateway's
 * router comes first in its listing, with no price, as the real one does.
 */
const FIXTURE_ENGINE = ((): string => {
  const e = new URLSearchParams(globalThis.location?.search ?? '').get('engine');
  return e === 'lobstack' || e === 'byok' || e === 'copilot' ? e : 'mock';
})();
const ROUTER: Bootstrap['models'][number] = {
  id: 'auto',
  name: 'Astacor',
  tier: 'balanced',
  inputUsdPerMTok: 0,
  outputUsdPerMTok: 0,
  cachedInputUsdPerMTok: 0,
  router: true,
};
const models: Bootstrap['models'] = [
  ...(FIXTURE_ENGINE === 'mock' || FIXTURE_ENGINE === 'lobstack' ? [ROUTER, ...MODEL_CATALOG] : MODEL_CATALOG),
  // Outside agents are listed beside the engine's models, as the daemon's multiplexed catalogue does.
  ...OUTSIDE_AGENT_MODELS,
];

/* ------------------------------------------------------------------ */
/* Providers                                                           */
/* ------------------------------------------------------------------ */

/**
 * The engine choice, held the way the daemon holds it.
 *
 * Two rules are worth faking properly rather than stubbing, because they are
 * the two the UI can get wrong without anything failing loudly:
 *
 *   - the key is write-only. What goes back out is `hasKey` and four
 *     characters, so a panel that tried to prefill the field would show blanks
 *     here exactly as it would against a real daemon.
 *   - `undefined` keeps the stored key and `''` forgets it. A picker that sent
 *     the field's value unconditionally would wipe the Gateway key below the
 *     first time somebody clicked Copilot to read what it said, and this
 *     fixture is where that shows up without a vault.
 *
 * `engine` starts on the mock runtime, which is what the fixtures are, while
 * the stored choice is Copilot -- the same shape a launch flag produces, minus
 * `overridden`.
 */
const fixtureJobs: Job[] = [
  {
    id: 'job_audit',
    title: 'Audit the other services for Fastify 4 call sites',
    brief: 'Audit the other services for Fastify 4 call sites, so we know what else the upgrade touches.',
    ownerBotId: 'bot_repo',
    threadId: 'th_job_audit',
    originThreadId: 'th_fastify',
    originMessageId: 'msg_job_card',
    origin: 'person',
    fromBotId: null,
    status: 'awaiting_plan',
    plan: {
      summary: 'Search every service for the three v5 breaking patterns, then list what changes where.',
      steps: [
        { text: 'List the services that depend on fastify 4' },
        { text: 'Search each for reply.status(), the logger option and plugin encapsulation' },
        { text: 'Write a table: service, file, change needed' },
      ],
      tools: ['shell', 'post_spreadsheet'],
      estimate: 'About ten minutes',
    },
    autoApprovePlan: false,
    planApprovedAt: null,
    resultSummary: null,
    reviewNote: null,
    createdAt: iso(2 * MIN),
    updatedAt: iso(1 * MIN),
    finishedAt: null,
  },
];
bindFixtureJobs(fixtureJobs);

/* Settings › Devices in fixture mode: this computer, an iPhone and a Windows PC. */
let fixtureDevices: DeviceView[] = [
  { id: 'dev_mac', kind: 'desktop', platform: 'macos', name: 'Dan’s MacBook Pro', appVersion: '0.11.28', lastSeenAt: new Date().toISOString(), current: true },
  { id: 'dev_iphone', kind: 'phone', platform: 'ios', name: 'Dan’s iPhone', appVersion: '1.0.0', lastSeenAt: new Date(Date.now() - 3 * 3600_000).toISOString(), current: false },
  { id: 'dev_pc', kind: 'desktop', platform: 'windows', name: 'Studio PC', appVersion: '0.11.27', lastSeenAt: new Date(Date.now() - 4 * 86400_000).toISOString(), current: false },
];
/* `?shared=1`: the workspace on screen is shared with a team, for the receipt's Copy link. */
const fixtureShared = new URLSearchParams(globalThis.location?.search ?? '').get('shared') === '1';
const FIXTURE_SHARED_VIEW: SharingView = {
  ...EMPTY_SHARING,
  signedIn: true,
  shared: {
    id: '0b6f3d2e-9a1c-4f5e-8d7b-112233445566',
    name: 'Northwind',
    team: { id: 'team_northwind', name: 'Northwind', slug: 'northwind' },
    role: 'owner',
    lastSyncAt: new Date().toISOString(),
    syncing: false,
    problem: null,
    waiting: 0,
  },
};
const FIXTURE_TEAM: SharedMembers = {
  team: { id: 'team_northwind', name: 'Northwind', slug: 'northwind' },
  role: 'owner',
  canInvite: true,
  members: [
    { name: 'Dan', email: 'dan@northwind.com', role: 'owner', you: true },
    { name: 'Sam Whitfield', email: 'sam@northwind.com', role: 'admin', you: false },
    { name: 'Marco Ruiz', email: 'marco@northwind.com', role: 'member', you: false },
    { name: 'Lena Brandt', email: 'lena@northwind.com', role: 'viewer', you: false },
  ],
  invites: [],
};
const fixtureSearch = { brave: '', tavily: '' };
const fixtureReceiptLinks = new Map<string, ReceiptShareView>();

const fixtureDevicesOffline = new URLSearchParams(globalThis.location?.search ?? '').get('devices') === 'offline';

const fixtureCloudAsk = new URLSearchParams(globalThis.location?.search ?? '').get('cloud');
const fixtureCloud: { computer: CloudComputer | null } = {
  computer:
    fixtureCloudAsk === 'have' || fixtureCloudAsk === 'capped' || fixtureCloudAsk === 'broken'
      ? { id: 'cloud_1', name: 'Northwind Office', address: 'quiet-otter-48213.lobstack.cloud', state: fixtureCloudAsk === 'broken' ? 'broken' : 'asleep', paused: fixtureCloudAsk === 'capped' ? 'cap' : null }
      : null,
};
function fixtureCloudView(): CloudView {
  const { computer } = fixtureCloud;
  const status = !providerState.lobstack.key || fixtureCloudAsk === 'out' ? 'signed-out' : fixtureCloudAsk === 'plan' ? 'plan' : fixtureCloudAsk === 'soon' ? 'unavailable' : fixtureCloudAsk === 'offline' ? 'offline' : 'ready';
  return { status, computer: status === 'ready' ? computer : null, offer: status === 'ready' && !computer ? { pricePerHour: 0.1, capUsd: 10, includedHours: null } : null, openUrl: 'https://www.lobstack.ai/cloud' };
}

function fixtureAccount(): AccountView {
  if (!providerState.lobstack.key) return { status: 'signed-out', account: null, checkedAt: null };
  return {
    status: 'ready',
    account: {
      userId: 'usr_fixture',
      email: 'dan@northwind.com',
      name: 'Dan',
      avatarUrl: null,
      org: { id: 'org_fixture', name: 'Northwind' },
      plan: 'team',
      deviceId: 'dev_mac',
    },
    checkedAt: new Date().toISOString(),
  };
}

const providerState = {
  engine: FIXTURE_ENGINE,
  configured: 'copilot' as 'copilot' | 'lobstack' | 'byok',
  lobstack: {
    baseUrl: '',
    key: 'lsk_live_8f21c4d9b7a1b2',
    orgName: '',
    signIn: null as MethodResults['provider.signIn'] | null,
  },
  /** One key per vendor, as the daemon keeps them since #62. */
  byok: {
    vendor: 'openai' as ByokVendorId,
    baseUrl: '',
    keys: { openai: '', anthropic: '', xai: '', gemini: '' } as Record<ByokVendorId, string>,
  },
};

/*
 * `?gate=1` is a fresh install on the Gateway with no key yet, so the sign-in
 * gate (NotSignedIn.tsx) can be photographed; `&signin=hold` keeps its sign-in
 * waiting on the imaginary browser.
 */
if (new URLSearchParams(globalThis.location?.search ?? '').get('gate') === '1') {
  providerState.configured = 'lobstack';
  providerState.lobstack.key = '';
  auth = providerAuth();
}

/** The BYOK key of the vendor in use. */
const byokKey = (): string => providerState.byok.keys[providerState.byok.vendor];

const hint = (key: string): string => (key ? `••••${key.slice(-4)}` : '');

function providerView(): ProviderView {
  return {
    engine: providerState.engine,
    configured: providerState.configured,
    overridden: false,
    lobstack: {
      baseUrl: providerState.lobstack.baseUrl,
      hasKey: providerState.lobstack.key.length > 0,
      keyHint: hint(providerState.lobstack.key),
      orgName: providerState.lobstack.key ? providerState.lobstack.orgName : '',
      signIn: providerState.lobstack.signIn,
    },
    byok: {
      vendor: providerState.byok.vendor,
      baseUrl: providerState.byok.baseUrl,
      hasKey: byokKey().length > 0,
      keyHint: hint(byokKey()),
      stored: {
        openai: providerState.byok.keys.openai.length > 0,
        anthropic: providerState.byok.keys.anthropic.length > 0,
        xai: providerState.byok.keys.xai.length > 0,
        gemini: providerState.byok.keys.gemini.length > 0,
      },
    },
  };
}

/** What each engine says about itself, given what is on file for it. */
function providerAuth(): Bootstrap['auth'] {
  if (providerState.configured === 'copilot') {
    return {
      authenticated: true,
      method: 'copilot',
      detail: 'GitHub Copilot, signed in as dan@northwind.com',
    };
  }
  const key = providerState.configured === 'lobstack' ? providerState.lobstack.key : byokKey();
  if (!key) {
    return {
      authenticated: false,
      method: 'none',
      detail:
        providerState.configured === 'lobstack'
          ? 'Not logged in to Lobstack yet. Use Log In with Lobstack, or paste an API key from the Console.'
          : 'No vendor API key on this machine.',
    };
  }
  return {
    authenticated: true,
    method: providerState.configured === 'lobstack' ? 'lobstack' : 'byok',
    detail:
      providerState.configured === 'lobstack'
        ? `Lobstack Gateway, key ${hint(key)}, org Northwind`
        : `${VENDORS.find((v) => v.value === providerState.byok.vendor)?.label ?? 'OpenAI'}, key ${hint(key)}`,
  };
}

/**
 * The demo's attachments.
 *
 * A screenshot and a CSV, because the two render differently on purpose: an
 * image is shown because somebody needs to look at it, a text file is a chip
 * because the reason to attach a CSV is that a bot needs to read it.
 *
 * The hashes are real. `sha256` doubles as the URL a thread requests, and the
 * two files really do live at `public/attachments/<that hash>` -- named by
 * their own content, exactly as the daemon names them on disk. So the demo
 * exercises the same route the product does rather than a special case, and a
 * made-up hash cannot quietly become a broken image icon in a screenshot.
 * `bytes` is what those files measure, for the same reason.
 */
/*
 * Files a bot put INTO the thread, as against files a person attached.
 *
 * Both are in these fixtures deliberately, on the same screen, because the
 * distinction is the whole design and it is easiest to get wrong in a UI
 * review: an attachment is context FOR a message and renders above it; an
 * artifact is the message's output and renders below it.
 */
const DEMO_ARTIFACTS: Artifact[] = [
  {
    id: 'art_1',
    runId: 'run_fastify_2',
    messageId: 'msg_4',
    kind: 'file',
    title: 'Every call site, before and after',
    uri: '',
    name: 'fastify-5-migration.pdf',
    mediaType: 'application/pdf',
    bytes: 14_660,
    sha256: '582ad4c34c4552a997ba488e3f05ad0c3c0a72275091bcb81529a427c067d0c9',
    metaJson: '{}',
    createdAt: iso(3 * MIN),
  },
];

/*
 * The board pack: one thread that exercises every preview the app draws --
 * a PDF, a Word memo, a deck, a workbook, a web page, a CSV, a notebook,
 * code, a diagram, an SVG, audio, video, an archive and a calendar -- plus a
 * reply with maths, a callout, a footnote, a Mermaid fence and a picture
 * that is a file in the thread. The files are real and live in
 * `public/attachments/<sha256>`, like the two above.
 */
const BOARD_PACK_MESSAGES: Message[] = [
  {
    id: 'msg_bp_1',
    threadId: 'th_board_pack',
    authorKind: 'human',
    authorId: 'user',
    bodyMd:
      'Put the Q3 board pack together: the report as a PDF, the memo in Word, a short deck, the 2027 forecast workbook, and a dashboard I can open in a browser.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(5 * HOUR),
    route: { intent: 'create', kind: 'document', confidence: 0.9, source: 'rule', reason: 'You asked for it as a document', botId: 'bot_ledger' },
  },
  {
    id: 'msg_bp_2',
    threadId: 'th_board_pack',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: 'Chart first, so everything else can use the same one.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(5 * HOUR - 2 * MIN),
  },
  {
    id: 'msg_bp_3',
    threadId: 'th_board_pack',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: [
      '## Q3 at a glance',
      '',
      'Revenue grew **9.4%** to $1.91M, and the West overtook North for the first time.[^1]',
      '',
      '![Revenue by region, Q2 against Q3](revenue-by-region.png)',
      '',
      '> [!NOTE]',
      '> Two enterprise renewals slipped into Q4. They are shown as pipeline, not revenue.',
      '',
      'Net revenue retention is',
      '',
      '$$NRR = \\frac{MRR_{start} + expansion - contraction - churn}{MRR_{start}}$$',
      '',
      'which puts the quarter at $NRR = 112\\%$.',
      '',
      '```mermaid',
      'flowchart LR',
      '  L[Ledger export] --> R{Reconciled?}',
      '  R -- yes --> P[Board pack]',
      '  R -- no --> F[Flag to finance]',
      '```',
      '',
      '```sql',
      'SELECT region, SUM(amount) AS revenue',
      'FROM invoices',
      "WHERE paid_at >= DATE '2026-07-01'",
      'GROUP BY region',
      'ORDER BY revenue DESC;',
      '```',
      '',
      '[^1]: West $490k against North $468k, per the ledger at close on 30 September.',
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(4 * HOUR + 40 * MIN),
  },
  {
    id: 'msg_bp_4',
    threadId: 'th_board_pack',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Also send the churn notebook, the reconciliation script, the release diagram, and the rest of what you made.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(4 * HOUR + 10 * MIN),
  },
  {
    id: 'msg_bp_5',
    threadId: 'th_board_pack',
    authorKind: 'bot',
    authorId: 'bot_ledger',
    bodyMd: 'Here they are. The archive has the report and both data files; the calendar file has the meeting and the weekly finance stand-up.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(4 * HOUR),
  },
];

const BOARD_PACK_ARTIFACTS: Artifact[] = [
  {
    id: 'art_bp_1',
    runId: 'run_board_pack',
    messageId: 'msg_bp_2',
    kind: 'file',
    title: 'Revenue by region, Q2 against Q3',
    uri: '',
    name: 'revenue-by-region.png',
    mediaType: 'image/png',
    bytes: 10_388,
    sha256: '4a862857acbab3f3bf1bb4ba4ab0695a018a9fc1dc932cb3fbb63c49b8b18b77',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_2',
    runId: 'run_board_pack',
    messageId: 'msg_bp_3',
    kind: 'file',
    title: 'Q3 board report',
    uri: '',
    name: 'q3-board-report.pdf',
    mediaType: 'application/pdf',
    bytes: 15_288,
    sha256: '9d18c9d4654e0de73edd5b107401d3bebd2087bf357b6a0c73b6051b1bcc6200',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_3',
    runId: 'run_board_pack',
    messageId: 'msg_bp_3',
    kind: 'file',
    title: 'Board memo: Q3 results',
    uri: '',
    name: 'board-memo.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: 46_403,
    sha256: 'f09713276ae4c718a7b6a56e35af52d7cc459652a231a84bf04f09aa8f057e73',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_4',
    runId: 'run_board_pack',
    messageId: 'msg_bp_3',
    kind: 'file',
    title: 'Q3 review deck',
    uri: '',
    name: 'q3-review.pptx',
    mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    bytes: 45_127,
    sha256: '68b601bccd19b72d370347df19be8da285bbafc77211f603428b61774ede18ee',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_5',
    runId: 'run_board_pack',
    messageId: 'msg_bp_3',
    kind: 'file',
    title: '2027 forecast',
    uri: '',
    name: 'forecast-2027.xlsx',
    mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    bytes: 6_138,
    sha256: '5ebf4551c516cb53f34fb6c61d5643dc17a4f50a2881c7e1daedbf7410cbe7e8',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_6',
    runId: 'run_board_pack',
    messageId: 'msg_bp_3',
    kind: 'file',
    title: 'Revenue dashboard',
    uri: '',
    name: 'revenue-dashboard.html',
    mediaType: 'text/html',
    bytes: 1_896,
    sha256: 'dfb095dcedf11663dffc7994a66e077740643ec1769070ec151bef81383a2d45',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_7',
    runId: 'run_board_pack',
    messageId: 'msg_bp_3',
    kind: 'file',
    title: 'Q3 revenue by account',
    uri: '',
    name: 'regional-revenue.csv',
    mediaType: 'text/csv',
    bytes: 2_317,
    sha256: '232649ef8184a3dd795e21e6e938275c164e640ada278051248ac703709a0528',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_8',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'Churn analysis',
    uri: '',
    name: 'churn-analysis.ipynb',
    mediaType: 'application/x-ipynb+json',
    bytes: 16_087,
    sha256: 'd90f6208029e235a74c3cfb24f5f7f4a2ed032f7490c7b6df1cda0d5f7e0315d',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_9',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'Payout reconciliation script',
    uri: '',
    name: 'reconcile.py',
    mediaType: 'text/x-python',
    bytes: 1_191,
    sha256: '52a3464b3791579201da37a4d9bb13ae5701715d8b744115613373772b165231',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_10',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'How a release goes out',
    uri: '',
    name: 'release-flow.mmd',
    mediaType: 'text/plain',
    bytes: 195,
    sha256: '044d2d26d131d636d5eab450dc154602abd331ee04abd4989b5b79bb1d9e33f4',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_11',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'Northwind mark',
    uri: '',
    name: 'northwind-mark.svg',
    mediaType: 'image/svg+xml',
    bytes: 453,
    sha256: '7f6730150fff4a6a8e9398fa2a97f8e88f5d604238b50bc0a9d44a772656ef10',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_12',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'Stand-up summary, read aloud',
    uri: '',
    name: 'standup-summary.wav',
    mediaType: 'audio/wav',
    bytes: 16_044,
    sha256: '676b7b4b800b36c078b5aa71493eb1eac6314515a4feebc60dab0608177f7aad',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_13',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'Product walkthrough',
    uri: '',
    name: 'product-walkthrough.webm',
    mediaType: 'video/webm',
    bytes: 45_184,
    sha256: 'a522eec4a6fa09db063b5088d24fd2ee10078169b8416e5d3122b2e9deac9b1c',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_14',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'Everything, in one archive',
    uri: '',
    name: 'board-pack.zip',
    mediaType: 'application/zip',
    bytes: 17_088,
    sha256: '62795082dcc8c1baa8178de031b70147a5836f70176676d68bc34c1a49ef56eb',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
  {
    id: 'art_bp_15',
    runId: 'run_board_pack',
    messageId: 'msg_bp_5',
    kind: 'file',
    title: 'Board meeting invites',
    uri: '',
    name: 'board-meeting.ics',
    mediaType: 'text/calendar',
    bytes: 626,
    sha256: '857d2cefb4ab3a78eafd60e4c55a040aebd8e3821f0c42c56d074713bc3ab58f',
    metaJson: '{}',
    createdAt: iso(4 * HOUR),
  },
];

messages.push(...BOARD_PACK_MESSAGES);
/*
 * The canvas (E5): a board letter in two versions -- the bot's, then the
 * person's edit -- and an app, so the version picker, Compare and an app
 * running sandboxed are all on screen in a demo. Real files, in
 * `public/attachments/<sha256>`.
 */
const LETTER_V1: Artifact = {
  id: 'art_bp_letter',
  runId: 'run_board_pack',
  messageId: 'msg_bp_3',
  kind: 'file',
  title: 'Q3 letter to the board',
  uri: '',
  name: 'q3-board-letter.md',
  mediaType: 'text/markdown',
  bytes: 764,
  sha256: '6ef8ada64d76b33692c2d65f0b091174fcad298ffbf6a8423adedd443a862afe',
  metaJson: '{}',
  createdAt: iso(4 * HOUR + 2 * MIN),
  seriesId: 'art_bp_letter',
  version: 1,
  author: 'bot',
};
const LETTER_V2: Artifact = {
  ...LETTER_V1,
  id: 'art_bp_letter_2',
  messageId: null,
  bytes: 900,
  sha256: 'aa38bf3d1ef7208e7f5d00973aa653855c6cccc49aa362b63f208909eff42769',
  createdAt: iso(3 * HOUR),
  version: 2,
  author: 'person',
};
const RUNWAY_APP: Artifact = {
  id: 'art_bp_app',
  runId: 'run_board_pack',
  messageId: 'msg_bp_5',
  kind: 'app',
  title: 'Runway calculator',
  uri: '',
  name: 'runway-calculator.html',
  mediaType: 'text/html',
  bytes: 2_843,
  sha256: '2269c57f435b149633d2d3f4a9ecf16587b93f934ae559ebc6d7a1a03d628bce',
  metaJson: '{}',
  createdAt: iso(4 * HOUR),
  seriesId: 'art_bp_app',
  version: 1,
  author: 'bot',
};
BOARD_PACK_ARTIFACTS.unshift(LETTER_V1);
BOARD_PACK_ARTIFACTS.push(RUNWAY_APP);
/* Two designs (the canvas's design tools): their files and answers are in fixtures/canvas-design.ts. */
BOARD_PACK_ARTIFACTS.push(...DESIGN_FIXTURE_ARTIFACTS.filter((a) => a.messageId));
/*
 * Taste (E7): two suggestions for the Ledger bot, with the edits behind them,
 * so the Taste panel and the card after a review have something to show.
 */
const fixtureFeedback: FeedbackEvent[] = [1, 2, 3, 4, 5].map((n) => ({
  id: `fbk_demo_${n}`,
  kind: n <= 3 ? ('edit' as const) : ('correction' as const),
  botId: 'bot_ledger',
  messageId: null,
  artifactId: n <= 3 ? 'art_bp_letter_2' : null,
  jobId: null,
  text: n === 4 ? 'Too long, make it shorter' : n === 5 ? 'Shorter please' : '',
  createdAt: iso((10 - n) * HOUR),
  readAt: iso(HOUR),
}));
/*
 * Bots that learn, step 2: what the Ledger bot suggests it learned, waiting,
 * and one it was told to keep, so the Improvements list and History both
 * have something to show.
 */
const fixtureImprovements: Improvement[] = [
  {
    id: 'imp_demo_pdf', botId: 'bot_ledger', scope: 'bot', scopeId: 'bot_ledger', kind: 'lesson', targetId: null, beforeText: null,
    afterText: 'Send reports as PDF, not Word.', rationale: 'You asked for a PDF on three reports in a row.',
    evidence: [{ type: 'feedback', id: 'fbk_demo_4' }, { type: 'feedback', id: 'fbk_demo_5' }, { type: 'run', id: 'run_demo_imp' }],
    confidence: 0.9, source: 'review', status: 'proposed', createdAt: now - 2 * HOUR, decidedAt: null, decidedBy: null, appliedRef: null, replay: null,
  },
  {
    id: 'imp_demo_close', botId: 'bot_ledger', scope: 'bot', scopeId: 'bot_ledger', kind: 'memory_edit', targetId: 'mem_demo_close', beforeText: 'Month-end close is on the 3rd',
    afterText: 'Month-end close is on the 5th working day', rationale: 'You corrected the close date twice this month.',
    evidence: [{ type: 'feedback', id: 'fbk_demo_4' }, { type: 'feedback', id: 'fbk_demo_5' }],
    confidence: 0.7, source: 'review', status: 'proposed', createdAt: now - 3 * HOUR, decidedAt: null, decidedBy: null, appliedRef: null, replay: null,
  },
  {
    id: 'imp_demo_acme', botId: 'bot_ledger', scope: 'client', scopeId: 'acme', kind: 'memory_add', targetId: null, beforeText: null,
    afterText: 'Acme wants invoices itemised by project.', rationale: 'You said so when you sent back the Acme invoice.',
    evidence: [{ type: 'feedback', id: 'fbk_demo_5' }],
    confidence: 0.6, source: 'review', status: 'proposed', createdAt: now - 5 * HOUR, decidedAt: null, decidedBy: null, appliedRef: null, replay: null,
  },
  {
    id: 'imp_demo_earned', botId: 'bot_ledger', scope: 'bot', scopeId: 'bot_ledger', kind: 'autonomy_grant',
    targetId: 'write:builtin:reports/month-end.md', beforeText: null, afterText: 'Edit `reports/month-end.md`',
    rationale: '12 clean yeses over 4 days',
    evidence: Array.from({ length: 12 }, (_, n) => ({ type: 'approval' as const, id: `apr_demo_earned_${n}` })),
    confidence: 1, source: 'detector', status: 'proposed', createdAt: now - 30 * 60_000, decidedAt: null, decidedBy: null, appliedRef: null, replay: null,
  },
  {
    id: 'imp_demo_skill', botId: 'bot_ledger', scope: 'bot', scopeId: 'bot_ledger', kind: 'skill_edit', targetId: 'skl_release_notes',
    beforeText: null, afterText: 'Sign off with "Thanks, team"', rationale: 'You added the same sign-off to the release notes twice.',
    evidence: [{ type: 'feedback', id: 'fbk_demo_4' }, { type: 'feedback', id: 'fbk_demo_5' }],
    confidence: 0.75, source: 'review', status: 'proposed', createdAt: now - HOUR, decidedAt: null, decidedBy: null, appliedRef: null,
    replay: { better: 2, of: 3, costUsd: 0.033, reportId: 'rpl_fx_demo' },
  },
  {
    id: 'imp_demo_kept', botId: 'bot_ledger', scope: 'bot', scopeId: 'bot_ledger', kind: 'lesson', targetId: null, beforeText: null,
    afterText: 'Lead with the total, then the reasons.', rationale: 'You moved the total to the top twice.',
    evidence: [{ type: 'feedback', id: 'fbk_demo_1' }, { type: 'feedback', id: 'fbk_demo_2' }],
    confidence: 0.8, source: 'review', status: 'kept', createdAt: now - 2 * DAY, decidedAt: now - DAY, decidedBy: 'owner', appliedRef: 'mem_demo_kept', replay: null,
  },
];

function fixtureImprovementLinks(): Record<string, EvidenceLink> {
  const out: Record<string, EvidenceLink> = {};
  for (const i of fixtureImprovements) {
    for (const e of i.evidence) {
      const f = fixtureFeedback.find((x) => x.id === e.id);
      out[e.id] = e.type === 'run'
        ? { type: 'run', id: e.id, label: 'Run yesterday', runId: e.id, threadId: null, messageId: null }
        : { type: e.type, id: e.id, label: f?.kind === 'edit' ? 'Your edit' : 'Your correction', runId: null, threadId: null, messageId: null };
    }
  }
  return out;
}

const fixtureTaste: TasteProposal[] = [
  {
    id: 'tst_demo_short',
    scope: 'bot',
    botId: 'bot_ledger',
    text: 'Keep it short: cut what is not needed.',
    evidence: ['fbk_demo_1', 'fbk_demo_2', 'fbk_demo_4', 'fbk_demo_5'],
    source: 'shorter',
    status: 'proposed',
    memoryId: null,
    createdAt: iso(HOUR),
    decidedAt: null,
  },
  {
    id: 'tst_demo_heads',
    scope: 'bot',
    botId: 'bot_ledger',
    text: 'Headings in sentence case, not Title Case.',
    evidence: ['fbk_demo_2', 'fbk_demo_3'],
    source: 'sentence-case-headings',
    status: 'proposed',
    memoryId: null,
    createdAt: iso(HOUR),
    decidedAt: null,
  },
];

/* Desktop control (E8.2): the kill switch's state, and a short record. */
let fixtureHalted = false;
const FIXTURE_AUDIT: ComputerAction[] = [
  { id: 'cxa_3', runId: 'run_board_pack', botId: 'bot_ledger', tool: 'type', app: 'Numbers', detail: { kind: 'type', chars: 412 }, outcome: 'refused', error: 'The window in front ("Sign in to iCloud") looks like a sign-in or a payment. Agents never type passwords or payment details: ask the person to type it themselves.', approvalId: null, beforeSha: null, afterSha: null, createdAt: iso(3 * HOUR + 4 * MIN) },
  { id: 'cxa_2', runId: 'run_board_pack', botId: 'bot_ledger', tool: 'click', app: 'Numbers', detail: { kind: 'click', x: 412, y: 220 }, outcome: 'done', error: null, approvalId: 'apr_x', beforeSha: null, afterSha: null, createdAt: iso(3 * HOUR + 5 * MIN) },
  { id: 'cxa_1', runId: 'run_board_pack', botId: 'bot_ledger', tool: 'open_app', app: 'Finder', detail: { kind: 'open_app', app: 'Numbers' }, outcome: 'done', error: null, approvalId: 'apr_x', beforeSha: null, afterSha: null, createdAt: iso(3 * HOUR + 6 * MIN) },
];

/*
 * Agent payments (Labs): Ledger has a wallet on Monad testnet with a little
 * test money, two verified payments today and one its rules refused. Every
 * other bot has none until Create Wallet.
 */
const LEDGER_WALLET = '0x8eE653A4AAC7823dfC91D10C30cFaeb5E9C9A4F7' as const;
const fixtureWallets = new Map<string, NonNullable<BotWalletView['wallet']>>([
  [
    'bot_ledger',
    {
      botId: 'bot_ledger',
      network: MONAD_TESTNET.id,
      address: LEDGER_WALLET,
      rules: { perPaymentUsd: 1, dailyUsd: 5, autoApproveUsd: 0.1, unattendedDailyUsd: 0.25, allowedPayees: [] },
      createdAt: iso(2 * DAY),
    },
  ],
]);
const fixturePayments: ChainPayment[] = [
  {
    id: 'pay_3',
    botId: 'bot_ledger',
    runId: 'run_board_pack',
    kind: 'x402',
    network: MONAD_TESTNET.id,
    asset: MONAD_TESTNET.usdc.address,
    amount: '10000',
    amountUsd: 0.01,
    from: LEDGER_WALLET,
    payTo: '0x9a3c51E2b0f6D4c8A7e3B19f2d0C6a5E8b4F1d27',
    host: 'localhost',
    unattended: false,
    status: 'verified',
    plan: {
      simulated: { ok: true, transfers: [] },
      resource: { url: 'http://localhost:4021/monad/status', description: 'Monad testnet status' },
      verdict: { verdict: 'allow', why: 'At or under $0.1, which goes ahead without asking.' },
    },
    txHash: '0x5f2c9e1a7b3d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8f9012a3b4c5d6e7f',
    verification: 'Verified on Monad testnet in block 4,812,113: 0.01 USDC from 0x8eE6… to 0x9a3c…, as planned.',
    createdAt: iso(14 * MIN),
    updatedAt: iso(14 * MIN),
  },
  {
    id: 'pay_2',
    botId: 'bot_ledger',
    runId: 'run_board_pack',
    kind: 'transfer',
    network: MONAD_TESTNET.id,
    asset: MONAD_TESTNET.usdc.address,
    amount: '50000',
    amountUsd: 0.05,
    from: LEDGER_WALLET,
    payTo: '0x3B7e0d2F9c41A8b6E5d7C0f1a2B3c4D5e6F7a8B9',
    host: null,
    unattended: false,
    status: 'verified',
    plan: {
      simulated: { ok: true, transfers: [] },
      gasLimit: '65000',
      verdict: { verdict: 'allow', why: 'At or under $0.1, which goes ahead without asking.' },
    },
    txHash: '0xa1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
    verification: 'Verified on Monad testnet in block 4,811,862: 0.05 USDC from 0x8eE6… to 0x3B7e…, as planned.',
    createdAt: iso(52 * MIN),
    updatedAt: iso(52 * MIN),
  },
  {
    id: 'pay_1',
    botId: 'bot_ledger',
    runId: 'run_board_pack',
    kind: 'transfer',
    network: MONAD_TESTNET.id,
    asset: MONAD_TESTNET.usdc.address,
    amount: '1500000',
    amountUsd: 1.5,
    from: LEDGER_WALLET,
    payTo: '0x3B7e0d2F9c41A8b6E5d7C0f1a2B3c4D5e6F7a8B9',
    host: null,
    unattended: false,
    status: 'refused',
    plan: {
      simulated: { ok: true, transfers: [] },
      verdict: { verdict: 'refuse', why: "$1.5 is over this agent's limit of $1 a payment." },
    },
    txHash: null,
    verification: null,
    createdAt: iso(HOUR + 5 * MIN),
    updatedAt: iso(HOUR + 5 * MIN),
  },
];

function walletView(botId: string): BotWalletView {
  const wallet = fixtureWallets.get(botId) ?? null;
  const payments = fixturePayments.filter((x) => x.botId === botId);
  return {
    botId,
    enabled: workspace.labsPayments === true,
    wallet,
    network: MONAD_TESTNET,
    on: wallet
      ? [
          { network: MONAD_TESTNET, ...(botId === 'bot_ledger' ? { native: '0.4812', usdc: '4.9' } : { native: '0', usdc: '0' }) },
          { network: BASE_SEPOLIA, native: '0', usdc: botId === 'bot_ledger' ? '2.5' : '0' },
        ]
      : [],
    balances: wallet
      ? botId === 'bot_ledger'
        ? { native: '0.4812', usdc: '4.9' }
        : { native: '0', usdc: '0' }
      : { native: null, usdc: null },
    // Today's spend as the daemon counts it; the fixture's payments are all from today.
    spent: botId === 'bot_ledger' ? { todayUsd: 0.06, unattendedTodayUsd: 0 } : spentSoFar(payments, new Date().toISOString()),
    payments,
  };
}

function createWallet(botId: string): BotWalletView {
  if (!workspace.labsPayments) throw new RequestError('FORBIDDEN', 'Agent payments are off. Turn them on in Settings → Labs.');
  if (!fixtureWallets.has(botId)) {
    const hex = [...botId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0');
    fixtureWallets.set(botId, {
      botId,
      network: MONAD_TESTNET.id,
      address: `0x${hex.repeat(5)}`,
      rules: cleanSpendingRules({}),
      createdAt: new Date().toISOString(),
    });
  }
  return walletView(botId);
}

/** Versions saved in this window: a person's edits in the canvas. */
const canvasEdits: Artifact[] = [LETTER_V2];

DEMO_ARTIFACTS.push(...BOARD_PACK_ARTIFACTS);

/*
 * Media a connector made (2026-10-04). Hailey asks Higgsfield for a picture
 * and a short clip; the generation is a job, so the URLs arrive from
 * `jobs_wait`, and media capture brings both files into the thread -- the
 * chips under the reply, the canvas opening on the picture, the video playing
 * there. The reply also links a reference picture that was NOT brought in,
 * which the fixture daemon refuses to fetch, so the link-click fallback (the
 * address and Open in Your Browser) is on screen too. Real files, in
 * `public/attachments/<sha256>`.
 */
const STUDIO_IMAGE_URL = 'https://cdn.higgsfield.ai/user_2k9/hf_20261004_sunset.png';
const STUDIO_VIDEO_URL = 'https://cdn.higgsfield.ai/user_2k9/hf_20261004_loop.mp4';
const STUDIO_REFERENCE_URL = 'https://images.example.com/reference/violet-mountains.jpg';
const STUDIO_PROMPT = 'A dreamy sunset over violet mountains, with a faint rainbow';
bots.push({
  ...bots[2]!,
  id: 'bot_studio',
  name: 'Hailey',
  role: 'Creative director: images and short video, made with Higgsfield',
  systemPrompt: 'You make images and short clips for the team with Higgsfield.',
  profileMd: '',
  modelPolicy: { primary: 'claude-sonnet-5', light: 'gemini-3.7-flash' },
  // Not Ledger's: its connectors, rules and face are its own.
  avatar: null,
  connectorIds: [],
  approvalRules: [],
  toolsOff: [],
  approvalPolicy: 'ask_on_write',
  budgetUsd: 10,
  createdAt: iso(12 * DAY),
  updatedAt: iso(2 * DAY),
});
channels.push({ id: 'ch_dm_studio', workspaceId: workspace.id, kind: 'dm', name: 'Hailey', ...CHANNEL_TEAM_DEFAULTS, memberBotIds: ['bot_studio'], archived: false, createdAt: iso(12 * DAY) });
threads.push({
  id: 'th_studio_sunset',
  channelId: 'ch_dm_studio',
  title: 'Sunset poster and a loop',
  runtimeSessionId: 'sess_51d0a3',
  botId: 'bot_studio',
  status: 'open',
  createdAt: iso(26 * MIN),
  lastActiveAt: iso(21 * MIN),
  skillHintDismissedAt: null,
});
messages.push(
  {
    id: 'msg_studio_1',
    threadId: 'th_studio_sunset',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: 'Use Higgsfield to make a dreamy sunset over violet mountains with a faint rainbow, and a four-second loop in the same colours.',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(26 * MIN),
  },
  {
    id: 'msg_studio_2',
    threadId: 'th_studio_sunset',
    authorKind: 'bot',
    authorId: 'bot_studio',
    bodyMd: [
      'Both came back from Higgsfield and are open in the canvas: the picture is **a-dreamy-sunset-over-violet-mountains-with-a-c5d257.png** and the loop is **a-dreamy-sunset-over-violet-mountains-with-a-61f6dc.mp4**.',
      '',
      `Originals: ${STUDIO_IMAGE_URL} and ${STUDIO_VIDEO_URL}. The palette came from this reference: ${STUDIO_REFERENCE_URL}`,
    ].join('\n'),
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: iso(21 * MIN),
  },
);
runs.push({
  ...runs[0]!,
  id: 'run_studio_1',
  messageId: 'msg_studio_2',
  threadId: 'th_studio_sunset',
  botId: 'bot_studio',
  status: 'done',
  prompt: messages.find((m) => m.id === 'msg_studio_1')!.bodyMd,
  costUsd: 0.0214,
  startedAt: iso(26 * MIN),
  endedAt: iso(21 * MIN),
  client: null,
});
{
  const studioSteps: Array<{ summary: string; agoMs: number; latencyMs: number; tool: string; args: unknown; result: unknown }> = [
    { summary: 'higgsfield/generate_image', agoMs: 25 * MIN, latencyMs: 1_820, tool: 'generate_image', args: { prompt: STUDIO_PROMPT, aspect_ratio: '1:1' }, result: { job_id: 'job_7f2a', status: 'queued' } },
    { summary: 'higgsfield/generate_video', agoMs: 25 * MIN - 3_000, latencyMs: 2_140, tool: 'generate_video', args: { prompt: `${STUDIO_PROMPT}, slow drifting light, seamless loop`, duration: 4 }, result: { job_id: 'job_7f2b', status: 'queued' } },
    {
      summary: 'higgsfield/jobs_wait',
      agoMs: 22 * MIN,
      latencyMs: 171_400,
      tool: 'jobs_wait',
      args: { job_ids: ['job_7f2a', 'job_7f2b'] },
      result: [
        JSON.stringify({ jobs: [{ id: 'job_7f2a', status: 'completed', results: { raw: { url: STUDIO_IMAGE_URL } } }, { id: 'job_7f2b', status: 'completed', results: { raw: { url: STUDIO_VIDEO_URL } } }] }),
        '',
        'Media in this result, handled by Lobstack:',
        `- Saved and shown to the person: "a-dreamy-sunset-over-violet-mountains-with-a-c5d257.png" (image from ${STUDIO_IMAGE_URL}).`,
        `- Saved and shown to the person: "a-dreamy-sunset-over-violet-mountains-with-a-61f6dc.mp4" (video from ${STUDIO_VIDEO_URL}).`,
      ].join('\n'),
    },
  ];
  studioSteps.forEach((seed, i) => {
    const stepId = `stp_studio_${i + 1}`;
    steps.push({
      id: stepId,
      runId: 'run_studio_1',
      ordinal: i + 1,
      kind: 'tool',
      summary: seed.summary,
      model: null,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      costUsd: 0,
      costBasis: null,
      savingsUsd: null,
      baselineModel: null,
      baselineReason: null,
      baselineCostUsd: null,
      latencyMs: seed.latencyMs,
      createdAt: iso(seed.agoMs),
      reasoning: null,
    });
    toolCalls.push({
      id: `tc_studio_${i + 1}`,
      stepId,
      runId: 'run_studio_1',
      server: 'higgsfield',
      tool: seed.tool,
      argsJson: JSON.stringify(seed.args),
      resultJson: JSON.stringify(seed.result),
      isReadOnly: false,
      ok: true,
      injection: null,
      createdAt: iso(seed.agoMs),
    });
  });
}
const STUDIO_ARTIFACTS: Artifact[] = [
  {
    id: 'art_studio_image',
    runId: 'run_studio_1',
    messageId: 'msg_studio_2',
    kind: 'file',
    title: STUDIO_PROMPT,
    uri: '',
    name: 'a-dreamy-sunset-over-violet-mountains-with-a-c5d257.png',
    mediaType: 'image/png',
    bytes: 199_947,
    sha256: 'c5d257c51033aebaaec34f481f52d5c2aed0b86d734ea7410778a0877544127f',
    metaJson: JSON.stringify({ source: 'connector', connector: 'higgsfield', tool: 'jobs_wait', sourceUrl: STUDIO_IMAGE_URL, prompt: STUDIO_PROMPT }),
    createdAt: iso(22 * MIN),
  },
  {
    id: 'art_studio_video',
    runId: 'run_studio_1',
    messageId: 'msg_studio_2',
    kind: 'file',
    title: STUDIO_PROMPT,
    uri: '',
    name: 'a-dreamy-sunset-over-violet-mountains-with-a-61f6dc.mp4',
    mediaType: 'video/mp4',
    bytes: 116_963,
    sha256: '61f6dcdcd053158c37710546d115f90f8b1db14af3f0b3389a98221d90e3bb5f',
    metaJson: JSON.stringify({ source: 'connector', connector: 'higgsfield', tool: 'jobs_wait', sourceUrl: STUDIO_VIDEO_URL, prompt: STUDIO_PROMPT }),
    createdAt: iso(22 * MIN),
  },
];
DEMO_ARTIFACTS.push(...STUDIO_ARTIFACTS);

/* One agent per part of the business, each waiting on one approval (fixtures/departments.ts). */
seedDepartments({ workspaceId: workspace.id, iso, bots, channels, threads, messages, runs, steps, toolCalls, approvals });
seedReceipts({ workspaceId: workspace.id, iso, bots, channels, threads, messages, runs, steps, toolCalls, approvals });
seedConversationDesign({ workspaceId: workspace.id, iso, bots, channels, threads, messages, runs, steps, toolCalls, approvals });
DEMO_ARTIFACTS.push(...budgetArtifacts(iso));
seedPaidReceipt({ workspaceId: workspace.id, iso, bots, channels, threads, messages, runs, steps, toolCalls, approvals });
if (flyInvoiceRequested()) seedFlyInvoice({ workspaceId: workspace.id, iso, bots, channels, threads, messages, runs, steps, toolCalls, approvals });
seedAgentReceipts({ workspaceId: workspace.id, iso, bots, channels, threads, messages, runs, steps, toolCalls, approvals });
approvals.forEach(asTheDaemonDecides);

/*
 * `?firstrun=new` is a workspace with nothing in it yet -- no agents, no
 * connectors, no skills, no channels, no automations -- so the guided first
 * run (FirstBot.tsx: "What do you want help with?") and the empty states of
 * Connectors and Skills can be photographed. Whatever is created afterwards
 * goes into the same arrays, so the flow can be walked to the end.
 */
if (new URLSearchParams(globalThis.location?.search ?? '').get('firstrun') === 'new') {
  for (const list of [bots, connectors, skills, channels, routines, approvals, presence] as unknown[][]) list.length = 0;
}

/*
 * `?agents=3` / `8` / `20`: that many agents in the rail, the fixture's own
 * first and made-up copies after them, to check the rail's rhythm at a few,
 * some and too many to fit (UI polish, 2026-12-08).
 */
{
  const want = Number(new URLSearchParams(globalThis.location?.search ?? '').get('agents'));
  if (Number.isInteger(want) && want > 0) {
    const live = bots.filter((b) => !b.archived);
    const names = ['Pitch Deck Builder', 'Content', 'Manga', 'Lead Desk', 'Events', 'Code Doctor', 'Research', 'Hiring', 'Support', 'Finance Ops'];
    for (let i = live.length; i < want; i += 1) {
      const from = live[i % live.length]!;
      const copy: Bot = { ...from, id: `bot_more_${i}`, name: `${names[i % names.length]}${i >= live.length + names.length ? ` ${i}` : ''}`, avatar: null };
      bots.push(copy);
      live.push(copy);
    }
    const keep = new Set(live.slice(0, want).map((b) => b.id));
    for (let i = bots.length - 1; i >= 0; i -= 1) if (!bots[i]!.archived && !keep.has(bots[i]!.id)) bots.splice(i, 1);
  }
}

/*
 * `?perms=many`: about three hundred tool switches across four agents and
 * three apps -- what a person ends up with after clicking Allow on every tool
 * of a big connector (Brandon's Settings › Permissions, 2026-12-08) -- so the
 * grouped Permissions page can be checked at that size.
 */
if (new URLSearchParams(globalThis.location?.search ?? '').get('perms') === 'many') {
  if (!connectors.some((c) => c.kind === 'higgsfield')) {
    connectors.push({ ...connectors[0]!, id: 'con_higgsfield', kind: 'higgsfield', label: 'Higgsfield', configJson: '{}', credentialRef: null, statusMessage: 'Connected.' });
  }
  const verbs = ['get', 'list', 'search', 'generate', 'create', 'update', 'delete', 'publish', 'export', 'cancel', 'upload', 'show'];
  const nouns: Record<string, string[]> = {
    higgsfield: ['preferences', 'project', 'folder', 'video_batch', 'image_batch', 'audio_batch', 'preset', 'voice', 'website', 'canvas', 'job', 'workspace', 'account_overview'],
    slack: ['message', 'channel', 'reaction', 'canvas', 'reminder', 'user_profile'],
    'stripe-hosted': ['refund', 'invoice', 'customer', 'payment_link', 'payout', 'subscription'],
  };
  const live = bots.filter((b) => !b.archived).slice(0, 4);
  live.forEach((bot, bi) => {
    const rules: NonNullable<Bot['approvalRules']> = [...(bot.approvalRules ?? [])];
    const servers = Object.keys(nouns);
    let n = 0;
    const cap: Record<string, number> = { higgsfield: 50 + bi * 3, slack: 14, 'stripe-hosted': 10 };
    for (const server of servers) {
      let made = 0;
      for (const noun of nouns[server]!) {
        for (const verb of verbs) {
          if (made >= cap[server]!) break;
          n += 1;
          if ((n + bi) % 3 === 0 && server !== 'higgsfield') continue;
          const writes = !['get', 'list', 'search', 'show'].includes(verb);
          const decision = verb === 'delete' && n % 4 === 0 ? 'deny' : writes && n % 3 === 0 ? 'ask' : 'allow';
          const tool = `${verb}_${noun}`;
          if (rules.some((r) => r.server === server && r.tool === tool)) continue;
          rules.push({ id: `tool_${server}_${tool}`, kind: 'mcp', server, tool, decision, source: 'tools' });
          made += 1;
        }
      }
    }
    bot.approvalRules = rules;
    const cons = connectors.filter((c) => servers.includes(c.kind)).map((c) => c.id);
    bot.connectorIds = [...new Set([...bot.connectorIds, ...cons])];
  });
}

/*
 * Install-to-first-answer (core firstAnswer.ts): installed an hour ago, the
 * first answer 3 min 12 s later. `?firstrun=new` has no answer yet.
 * `&shared=1` starts with the switch on and the number sent.
 */
const FIRST_INSTALLED = new Date(Date.now() - 60 * 60_000).toISOString();
const fixtureNexShare = nexShareFixture();
let fixtureAgentRecordsOn = false;

const firstAnswerShare = {
  on: new URLSearchParams(globalThis.location?.search ?? '').get('shared') === '1',
  asked: new URLSearchParams(globalThis.location?.search ?? '').get('shared') === '1',
  sentAt: null as string | null,
};
if (firstAnswerShare.on) firstAnswerShare.sentAt = new Date(Date.parse(FIRST_INSTALLED) + 193_000).toISOString();
function fixtureFirstAnswer(): MethodResults['firstAnswer.get'] {
  const answered = emptyWorkspace() ? null : new Date(Date.parse(FIRST_INSTALLED) + 192_000).toISOString();
  return {
    installedAt: FIRST_INSTALLED,
    firstAnswerAt: answered,
    seconds: answered ? 192 : null,
    backfilled: false,
    // No reply in the fixtures is the first answer, so the question is never under one of them.
    firstAnswerMessageId: null,
    share: { available: true, on: firstAnswerShare.on, asked: firstAnswerShare.asked, sentAt: firstAnswerShare.sentAt },
  };
}

/** `media.preview` for the fixtures: the reference link is refused, as a CDN that forbids hotlinking would. */
function fixtureMediaPreview(url: string): MethodResults['media.preview'] {
  if (!/^https?:\/\//i.test(url) || url === STUDIO_REFERENCE_URL) {
    throw new RequestError('BAD_REQUEST', 'That link could not be shown here: the server answered HTTP 403.');
  }
  const video = /\.(mp4|webm|mov)(\?|$)/i.test(url);
  const file = STUDIO_ARTIFACTS[video ? 1 : 0]!;
  return { url, sha256: file.sha256, mediaType: file.mediaType, name: file.name, bytes: file.bytes };
}

const DEMO_ATTACHMENTS: Attachment[] = [
  {
    id: 'att_1',
    messageId: 'msg_eng_attach',
    kind: 'image',
    name: 'ci-run-4127.png',
    mediaType: 'image/png',
    bytes: 58_726,
    sha256: '94581371e1bc27a7612c223156c433973bd9df775e841d3f67de22154acca397',
    createdAt: iso(10 * MIN),
  },
  {
    id: 'att_2',
    messageId: 'msg_eng_attach',
    kind: 'text',
    name: 'auth-suite-timings.csv',
    mediaType: 'text/csv',
    bytes: 460,
    sha256: '4387425c94b0f4187f4197f3c5132e77bff5fda5dbee20722b7ed348cf7b4de3',
    createdAt: iso(10 * MIN),
  },
];

/*
 * The library and Home.
 *
 * Documents from across the workspace, including one a routine rewrites every
 * morning -- so the versions grouping is on screen in a demo, not only in a
 * test. The thread-attached PDF above is in here too: the library is every
 * file a bot made, wherever it made it.
 */
const LIBRARY_ARTIFACTS: Array<{ artifact: Artifact; botId: string; threadId: string }> = [
  ...[0, 1, 2].map((n) => ({
    artifact: {
      id: `art_digest_${n}`,
      runId: `run_digest_${n}`,
      messageId: null,
      kind: 'file' as const,
      title: 'Morning inbox digest',
      uri: '',
      name: 'morning-digest.md',
      mediaType: 'text/markdown',
      bytes: 3_412 - n * 120,
      sha256: String(n + 1).repeat(64),
      metaJson: '{}',
      createdAt: iso(7 * HOUR + n * 24 * HOUR),
    },
    botId: 'bot_triage',
    threadId: 'th_triage_morning',
  })),
  {
    artifact: {
      id: 'art_brief',
      runId: 'run_1',
      messageId: null,
      kind: 'file',
      title: 'Fastify 5 upgrade: risk brief',
      uri: '',
      name: 'fastify-5-risk-brief.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: 18_944,
      sha256: 'd'.repeat(64),
      metaJson: '{}',
      createdAt: iso(47 * MIN),
    },
    botId: 'bot_repo',
    threadId: 'th_fastify',
  },
  { artifact: DEMO_ARTIFACTS[0]!, botId: 'bot_repo', threadId: 'th_fastify' },
  ...[LETTER_V1, LETTER_V2, RUNWAY_APP, ...DESIGN_FIXTURE_ARTIFACTS].map((artifact) => ({ artifact, botId: 'bot_ledger', threadId: 'th_board_pack' })),
  {
    artifact: {
      id: 'art_payout',
      runId: 'run_ledger',
      messageId: null,
      kind: 'file',
      title: 'September payout reconciliation',
      uri: '',
      name: 'payout-reconciliation.md',
      mediaType: 'text/markdown',
      bytes: 6_120,
      sha256: 'e'.repeat(64),
      metaJson: '{}',
      createdAt: iso(25 * HOUR),
    },
    botId: 'bot_ledger',
    threadId: 'th_ledger_payout',
  },
  /*
   * The same reconciliation as Word and PDF, written by the same run: they
   * fold into its row as "Also as Word, PDF" rather than being rows of their
   * own (core/library.ts `groupVersions`).
   */
  ...(
    [
      ['art_payout_docx', 'payout-reconciliation.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 21_480],
      ['art_payout_pdf', 'payout-reconciliation.pdf', 'application/pdf', 64_210],
    ] as const
  ).map(([id, name, mediaType, bytes]) => ({
    artifact: {
      id,
      runId: 'run_ledger',
      messageId: null,
      kind: 'file' as const,
      title: 'September payout reconciliation',
      uri: '',
      name,
      mediaType,
      bytes,
      sha256: id.padEnd(64, '0'),
      metaJson: '{}',
      createdAt: iso(25 * HOUR),
    },
    botId: 'bot_ledger',
    threadId: 'th_ledger_payout',
  })),
  /* The board pack's chart, deck, workbook and diagram: a picture with a real
     thumbnail, and one row of each kind the Library names in a word. */
  ...BOARD_PACK_ARTIFACTS.filter((a) => /\.(png|pptx|xlsx|mmd)$/.test(a.name)).map((artifact) => ({
    artifact,
    botId: 'bot_ledger',
    threadId: 'th_board_pack',
  })),
  {
    artifact: {
      id: 'art_csv',
      runId: 'run_ledger',
      messageId: null,
      kind: 'file',
      title: 'Unmatched transfers',
      uri: '',
      name: 'unmatched-transfers.csv',
      mediaType: 'text/csv',
      bytes: 1_204,
      sha256: 'f'.repeat(64),
      metaJson: '{}',
      createdAt: iso(25 * HOUR),
    },
    botId: 'bot_ledger',
    threadId: 'th_ledger_payout',
  },
];

function isDocument(a: Artifact): boolean {
  return /markdown|pdf|wordprocessingml/i.test(a.mediaType) || /\.(md|docx|pdf)$/i.test(a.name);
}

function libraryList(p: MethodParams['artifact.list']): LibraryEntry[] {
  const q = (p.query ?? '').trim().toLowerCase();
  const rows = LIBRARY_ARTIFACTS.filter((r) => {
    const { artifact: a, botId } = r;
    if (p.kind === 'documents' && !isDocument(a)) return false;
    if (p.kind === 'files' && (isDocument(a) || a.kind === 'app')) return false;
    if (p.kind === 'apps' && a.kind !== 'app') return false;
    if (p.botId && botId !== p.botId) return false;
    if (p.threadId && r.threadId !== p.threadId) return false;
    if (q && !a.name.toLowerCase().includes(q) && !a.title.toLowerCase().includes(q)) return false;
    return true;
  })
    .sort((x, y) => Date.parse(y.artifact.createdAt) - Date.parse(x.artifact.createdAt))
    .map((r) => ({ ...r, threadTitle: threads.find((t) => t.id === r.threadId)?.title ?? '' }));
  return groupVersions(rows).slice(0, p.limit ?? 300);
}

function allFixtureArtifacts(): Artifact[] {
  const all = new Map<string, Artifact>();
  for (const a of [...DEMO_ARTIFACTS, ...LIBRARY_ARTIFACTS.map((r) => r.artifact), ...canvasEdits, ...DESIGN_EDITS]) all.set(a.id, a);
  return [...all.values()];
}

export function fixtureArtifactDetail(id: string): ArtifactDetail {
  const all = allFixtureArtifacts();
  const artifact = all.find((a) => a.id === id);
  if (!artifact) throw new RequestError('NOT_FOUND', 'That file no longer exists.');
  const row = LIBRARY_ARTIFACTS.find((r) => r.artifact.id === id || (r.artifact.seriesId ?? r.artifact.id) === artifact.seriesId);
  const msg = artifact.messageId ? messages.find((m) => m.id === artifact.messageId) : undefined;
  const threadId = row?.threadId ?? msg?.threadId ?? '';
  const series = artifact.seriesId ?? artifact.id;
  return {
    artifact,
    botId: row?.botId ?? msg?.authorId ?? '',
    threadId,
    threadTitle: threads.find((t) => t.id === threadId)?.title ?? '',
    versions: all.filter((a) => (a.seriesId ?? a.id) === series).sort((a, b) => (b.version ?? 1) - (a.version ?? 1)),
  };
}

/*
 * `?firstrun=0` shows Home as a brand-new workspace sees it, so the
 * getting-started card can be photographed without a second set of fixtures.
 */
function freshWorkspace(): boolean {
  const v = new URLSearchParams(globalThis.location?.search ?? '').get('firstrun');
  return v === '0' || v === 'new';
}

/** `?firstrun=new`: nothing has happened here yet, so Home has nothing to list. */
function emptyWorkspace(): boolean {
  return new URLSearchParams(globalThis.location?.search ?? '').get('firstrun') === 'new';
}

/** A fixture snippet with its matches marked, as the daemon's FTS `snippet()` returns it. */
function markHits(text: string, words: readonly string[]): string {
  if (words.length === 0) return text;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${esc.join('|')})[\\p{L}\\p{N}]*`, 'giu'), (m) => `${HIT_OPEN}${m}${HIT_CLOSE}`);
}

function homeOverview(): MethodResults['home.overview'] {
  const title = (id: string): string => threads.find((t) => t.id === id)?.title ?? '';
  const summary = (run: Run) => ({ run, threadTitle: title(run.threadId) });
  const overnight: Run = {
    ...runs[0]!,
    id: 'run_digest_0',
    threadId: 'th_triage_morning',
    botId: 'bot_triage',
    prompt: 'Morning inbox sweep',
    costUsd: 0.0412,
    startedAt: iso(7 * HOUR + 3 * MIN),
    endedAt: iso(7 * HOUR),
    routineId: 'rtn_sweep',
    initiator: 'routine',
  };
  const fresh = freshWorkspace();
  if (emptyWorkspace()) {
    return { working: [], recent: [], documents: [], spendTodayUsd: 0, firstRun: { realTasks: 0, documents: 0 } };
  }
  return {
    working: runs.filter((r) => r.status === 'running' || r.status === 'awaiting_approval').map(summary),
    /* Northwind's overnight inbox sweep is not the personal workspace's. */
    recent: [...runs.filter((r) => r.endedAt && Date.now() - Date.parse(r.endedAt) < 24 * HOUR), ...(householdRequested() ? [] : [overnight])]
      .sort((a, b) => Date.parse(b.endedAt!) - Date.parse(a.endedAt!))
      .map(summary),
    documents: libraryList({ kind: 'documents' }).slice(0, 5),
    spendTodayUsd: 1.84,
    firstRun: fresh ? { realTasks: 0, documents: 0 } : { realTasks: 3, documents: 4 },
  };
}

/*
 * The Fastify thread's branch: the four call-site changes it proposed, one
 * committed and the rest still in the worktree -- so the changes panel opens
 * on step one, as it would mid-task.
 */
const FASTIFY_DIFF = [
  'diff --git a/package.json b/package.json',
  'index 3f2a1c0..9b8d7e1 100644',
  '--- a/package.json',
  '+++ b/package.json',
  '@@ -14,7 +14,7 @@',
  '   "dependencies": {',
  '-    "fastify": "^4.28.1",',
  '+    "fastify": "^5.2.0",',
  '     "@fastify/cors": "^9.0.1",',
  'diff --git a/src/server.ts b/src/server.ts',
  'index 81c0a2e..4d1f9b3 100644',
  '--- a/src/server.ts',
  '+++ b/src/server.ts',
  '@@ -22,11 +22,11 @@ export async function build() {',
  '   const app = Fastify({ logger });',
  '-  app.register(cors, { origin: true });',
  '+  await app.register(cors, { origin: true });',
  '-  app.setErrorHandler((err, req, reply) => {',
  '-    reply.code(err.statusCode || 500).send({ error: err.message });',
  '+  app.setErrorHandler((err, _req, reply) => {',
  '+    reply.code(err.statusCode ?? 500).send({ error: err.message });',
  '   });',
  'diff --git a/src/routes/health.ts b/src/routes/health.ts',
  'new file mode 100644',
  'index 0000000..e69de29',
  '--- /dev/null',
  '+++ b/src/routes/health.ts',
  '@@ -0,0 +1,6 @@',
  "+import type { FastifyInstance } from 'fastify';",
  '+',
  '+export async function health(app: FastifyInstance): Promise<void> {',
  "+  app.get('/health', async () => ({ ok: true }));",
  '+}',
  '+',
  '',
].join('\n');

let fixtureChanges: NonNullable<MethodResults['repo.changes']> = {
  repoId: 'repo_gateway',
  repoName: 'api-gateway',
  kind: 'clone',
  branch: 'lob/th_fastify',
  base: 'origin/main',
  baseBranch: 'main',
  files: [
    { path: 'package.json', status: 'modified', additions: 1, deletions: 1 },
    { path: 'src/routes/health.ts', status: 'added', additions: 6, deletions: 0 },
    { path: 'src/server.ts', status: 'modified', additions: 3, deletions: 3 },
  ],
  additions: 10,
  deletions: 4,
  commits: [
    { sha: 'a41f09e'.padEnd(40, '0'), subject: 'Bump fastify to 5', author: 'Repo Watcher', date: iso(46 * MIN) },
  ],
  uncommitted: true,
  pushed: 'none',
  remote: { host: 'github', slug: 'northwind/api-gateway', webUrl: 'https://github.com/northwind/api-gateway' },
  diff: FASTIFY_DIFF,
  truncated: false,
};

/** What "Ask again" took, by its Undo token, in the fixtures. */
const fixtureUndos = new Map<string, () => void>();

/** Every standing yes in the fixtures, as the daemon lists them (server rpcPermissions.ts). */
function fixtureStanding(): StandingGrant[] {
  const now = Date.now();
  const out: StandingGrant[] = [
    ...fixtureFolderGrants.map((g) => ({ id: standingId.folder(g.id), kind: 'folder' as const, botId: g.botId, subject: g.path, since: g.createdAt, uses: g.uses ?? 2 })),
    ...fixtureGrants
      .filter((g) => g.revokedAt === null && (g.expiresAt === null || Date.parse(g.expiresAt) > now))
      .map((g) => ({ id: standingId.earned(g.id), kind: 'earned' as const, botId: g.botId, subject: g.label, since: g.grantedAt, uses: g.uses, stillAsks: hardAskOfShapeKey(g.fingerprint) })),
  ];
  return out.sort((a, b) => (a.since ?? '').localeCompare(b.since ?? ''));
}

/**
 * `?spend=room` or `?spend=near`: Ledger's monthly limit set so its card for
 * a $52.40 checkout, on top of the $412 it paid this month, sits well under
 * it, or past 90% (core spendLimit.ts). `?pay=flyio` sets it to $500 for the
 * Fly.io invoice (fixtures/flyInvoice.ts).
 */
function fixtureLedgerBudget(): number {
  if (flyInvoiceRequested()) return 500;
  const v = new URLSearchParams(globalThis.location?.search ?? '').get('spend');
  return v === 'room' ? 1000 : v === 'near' ? 480 : 15;
}

/** `?boot=down` or `?boot=workspace`: a start that fails, and `?boot=slow` one that never ends, for the boot screen's fixtures. */
function bootParam(): string | null {
  return new URLSearchParams(globalThis.location?.search ?? '').get('boot');
}

/** True when the URL asks for the in-memory daemon. */
export function fixturesRequested(search = globalThis.location?.search ?? ''): boolean {
  const v = new URLSearchParams(search).get('fixtures');
  return v === '1' || v === 'true';
}

/**
 * A bot's scorecard in the fixtures (bots that learn, phase 1): six weeks of
 * steady, made-up days -- a bot that gets better week on week -- and its real
 * fixture runs as the recent list.
 */
/** Two agents removed before removing deleted anything. */
let fixtureLeft = { agents: [{ id: 'bot_old1', name: 'Scout' }, { id: 'bot_old2', name: 'Old Ledger' }], teams: [] as Array<{ id: string; name: string }> };

function fixtureScorecard(botId: string): MethodResults['bot.scorecard'] {
  const today = localDay(new Date(now));
  const seed = [...botId].reduce((a, c) => a + c.charCodeAt(0), 0);
  const days: BotScoreDay[] = [];
  for (let i = 0; i < 42; i += 1) {
    const r = (seed + i * 7) % 5;
    if (r === 4) continue; // a quiet day
    const week = Math.floor((41 - i) / 7);
    const runsToday = 2 + (r % 3);
    const failed = r === 0 && week < 3 ? 1 : 0;
    const changed = week < 2 ? 1 : r === 1 ? 1 : 0;
    days.push({
      botId,
      day: addDays(today, -(41 - i)),
      runs: runsToday,
      finished: Math.max(0, runsToday - failed - changed),
      finishedWithChanges: changed,
      denied: 0,
      failed,
      stopped: 0,
      abandoned: 0,
      approvals: 1,
      approvedUnedited: week < 2 ? 0 : 1,
      corrections: changed,
      thumbsUp: r % 2,
      thumbsDown: 0,
      costUsd: 0.018 * runsToday,
      activeMinutes: 1.5 * runsToday,
    });
  }
  const outcomeOf = (status: string): RunOutcome | null =>
    status === 'done' ? 'finished' : status === 'failed' ? 'failed' : status === 'cancelled' ? 'stopped' : null;
  return {
    scorecard: buildScorecard(botId, days, today),
    runs: runs
      .filter((r) => r.botId === botId && r.endedAt)
      .sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
      .slice(0, 20)
      .map((r) => ({
        runId: r.id,
        threadId: r.threadId,
        prompt: (r.prompt.split('\n')[0] ?? '').slice(0, 200),
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        outcome: r.outcome ?? outcomeOf(r.status),
        costUsd: r.costUsd,
      })),
  };
}

/*
 * `?fixtures=1&ws=home` is Alex Morgan's personal workspace
 * (fixtures/household.ts) in place of Northwind: five everyday agents, each
 * with one thread and one approval waiting, and nothing of the company's -- no
 * agents, channels, automations, jobs or files -- so the rail, Home and
 * Approvals show only them. Last in the module, so every Northwind list exists
 * to be emptied.
 */
if (householdRequested()) {
  const templates = { template: bots.find((b) => b.id === 'bot_ledger')!, runTemplate: runs[0]! };
  for (const list of [
    bots, channels, threads, messages, runs, steps, toolCalls, approvals, presence, routines, triggers, skills,
    fixtureJobs, tables, DEMO_ARTIFACTS, DEMO_ATTACHMENTS, LIBRARY_ARTIFACTS, canvasEdits,
  ] as unknown[][]) {
    list.length = 0;
  }
  Object.assign(workspace, HOUSEHOLD_WORKSPACE);
  seedHousehold({ workspaceId: workspace.id, iso, bots, channels, threads, messages, runs, steps, toolCalls, approvals }, templates);
  approvals.forEach(asTheDaemonDecides);
  const zapier: Connector = {
    ...connectors.find((c) => c.id === 'con_slack')!,
    id: 'con_zapier',
    kind: 'zapier',
    label: 'Zapier — alex.morgan@mail.example',
    configJson: JSON.stringify({ url: 'https://mcp.zapier.com/api/v1/connect' }),
    credentialRef: 'keychain:harness/zapier/alex',
    statusMessage: 'Connected. 4 tools.',
  };
  const tavily: Connector = {
    ...zapier,
    id: 'con_tavily',
    kind: 'tavily',
    label: 'Tavily',
    configJson: JSON.stringify({ url: 'https://mcp.tavily.com/mcp' }),
    credentialRef: 'keychain:harness/tavily/alex',
    statusMessage: 'Connected. 2 tools.',
  };
  connectors.length = 0;
  connectors.push(zapier, tavily);
  for (const b of bots) {
    b.connectorIds = b.name === 'Writer' ? [] : b.name === 'Research' ? ['con_zapier', 'con_tavily'] : ['con_zapier'];
    presence.push({ botId: b.id, state: 'needs_you', pendingApprovals: 1, activeRuns: 0, spendMtdUsd: 0.4, budgetPaused: false });
  }
  spend.totalUsd = 1.62;
  spend.byBot = bots.map((b) => ({ botId: b.id, botName: b.name, usd: 0.4, runs: 6, requests: 31, sideUsd: 0 }));
}
