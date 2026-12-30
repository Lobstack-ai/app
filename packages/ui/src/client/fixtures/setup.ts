/**
 * Fixture scene for in-chat setup (`?fixtures=1`): Triage asks for what a job
 * needs with one card, and the person finishes it in the card.
 *
 *   "Plan the launch in Notion"     connect, waiting: Sign in with Notion
 *                                   finishes after a moment here, the card
 *                                   says Connected, and the run carries on
 *   "Turn the notes into a page"    connect, done: Connected, and the reply
 *                                   that came after
 *   "File these in Linear"          connect by key: the entry's own fields
 *   "Check the Stripe refunds"      give access: Stripe is in the workspace,
 *                                   not Triage's, one click
 *   "Answer the refund emails"      a skill from the library, one click
 *
 * The approvals are the cards; deciding one goes through the fixture's own
 * `approval.decide`, as it would through the daemon's.
 */
import { skillLibrary, type Approval, type Message, type Run, type Step, type Thread, type ToolCall } from '@harness/core';

const MIN = 60_000;
const at = (agoMs: number): string => new Date(Date.now() - agoMs).toISOString();

const BOT = 'bot_triage';
const CHANNEL = 'ch_dm_triage';

/** The connector kind whose demo sign-in finishes by itself (fixtures.ts `connector.signIn`). */
export const SETUP_SIGNIN_KIND = 'notion-hosted';

const thread = (id: string, title: string, agoMs: number): Thread => ({
  id,
  channelId: CHANNEL,
  title,
  runtimeSessionId: `sess_${id}`,
  botId: BOT,
  status: 'open',
  createdAt: at(agoMs),
  lastActiveAt: at(agoMs - MIN),
  skillHintDismissedAt: null,
});

export const SETUP_THREADS: Thread[] = [
  thread('th_su_notion', 'Plan the launch in Notion', 4 * MIN),
  thread('th_su_done', 'Turn the notes into a page', 40 * MIN),
  thread('th_su_linear', 'File these in Linear', 70 * MIN),
  thread('th_su_stripe', 'Check the Stripe refunds', 100 * MIN),
  thread('th_su_skill', 'Answer the refund emails', 130 * MIN),
];

const msg = (id: string, threadId: string, human: boolean, bodyMd: string, agoMs: number): Message => ({
  id,
  threadId,
  authorKind: human ? 'human' : 'bot',
  authorId: human ? 'user' : BOT,
  bodyMd,
  handoffFromBotId: null,
  askedBotId: null,
  refusal: null,
  parentId: null,
  triggerDepth: 0,
  createdAt: at(agoMs),
});

export const SETUP_MESSAGES: Message[] = [
  msg('msg_su_h1', 'th_su_notion', true, 'Plan the launch week in our Notion roadmap: one page per day, owners from the thread.', 4 * MIN),
  msg('msg_su_b1', 'th_su_notion', false, 'I need Notion for this. Connect it below and I’ll carry on.', 3 * MIN),
  msg('msg_su_h2', 'th_su_done', true, 'Turn today’s meeting notes into a Notion page under Launch.', 40 * MIN),
  msg(
    'msg_su_b2',
    'th_su_done',
    false,
    'Done: **Launch — meeting notes, 27 Oct** is under Launch in Notion, with the four decisions and seven actions as a checklist. ' +
      'I put Priya and Sam as owners where the notes named them; two actions have no owner yet.',
    38 * MIN,
  ),
  msg('msg_su_h3', 'th_su_linear', true, 'File the five bugs from this morning’s support emails in Linear.', 70 * MIN),
  msg('msg_su_b3', 'th_su_linear', false, 'I need Linear to file these. Connect it below and I’ll carry on.', 69 * MIN),
  msg('msg_su_h4', 'th_su_stripe', true, 'Which of this week’s refund emails already have a refund in Stripe?', 100 * MIN),
  msg('msg_su_b4', 'th_su_stripe', false, 'Stripe is connected here but not to me. Say yes below and I’ll check them.', 99 * MIN),
  msg('msg_su_h5', 'th_su_skill', true, 'Draft replies to the refund emails, the way we always answer them.', 130 * MIN),
  msg('msg_su_b5', 'th_su_skill', false, 'There’s a skill for exactly this. Add it below and I’ll draft them with it.', 129 * MIN),
];

const run = (id: string, messageId: string, threadId: string, status: Run['status'], agoMs: number): Run => ({
  id,
  messageId,
  threadId,
  botId: BOT,
  status,
  prompt: '',
  error: null,
  tokensIn: 6_400,
  tokensOut: 120,
  tokensCached: 2_000,
  costUsd: 0.0062,
  startedAt: at(agoMs),
  endedAt: status === 'done' ? at(agoMs - 90_000) : null,
  routineId: null,
  initiator: 'person',
});

export const SETUP_RUNS: Run[] = [
  run('run_su_notion', 'msg_su_b1', 'th_su_notion', 'awaiting_approval', 3 * MIN),
  run('run_su_done', 'msg_su_b2', 'th_su_done', 'done', 40 * MIN),
  run('run_su_linear', 'msg_su_b3', 'th_su_linear', 'awaiting_approval', 69 * MIN),
  run('run_su_stripe', 'msg_su_b4', 'th_su_stripe', 'awaiting_approval', 99 * MIN),
  run('run_su_skill', 'msg_su_b5', 'th_su_skill', 'awaiting_approval', 129 * MIN),
];

export const SETUP_STEPS: Step[] = [];
export const SETUP_TOOL_CALLS: ToolCall[] = [];
function tool(runId: string, n: number, agoMs: number, name: string, args: unknown, result: unknown): void {
  const stepId = `stp_su_${runId}_${n}`;
  SETUP_STEPS.push({
    id: stepId,
    runId,
    ordinal: n,
    kind: 'tool',
    summary: `harness/${name}`,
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
    latencyMs: 310,
    createdAt: at(agoMs),
    reasoning: null,
  });
  SETUP_TOOL_CALLS.push({
    id: `tc_su_${runId}_${n}`,
    stepId,
    runId,
    server: 'harness',
    tool: name,
    argsJson: JSON.stringify(args),
    resultJson: result === null ? null : JSON.stringify(result),
    isReadOnly: name.startsWith('list_'),
    ok: true,
    injection: null,
    createdAt: at(agoMs),
  });
}

tool('run_su_notion', 1, 3 * MIN, 'list_connectors', { search: 'notion' }, { search: [{ service: 'Notion', state: 'not connected' }] });
tool('run_su_notion', 2, 3 * MIN - 4_000, 'request_connector', { service: 'Notion', reason: 'To build the launch-week pages in your roadmap.' }, null);
tool('run_su_done', 1, 40 * MIN, 'request_connector', { service: 'Notion', reason: 'To put the meeting notes under Launch.' }, {
  ok: true,
  app: 'Notion',
  text: 'Notion is connected and given to you.',
});
tool('run_su_linear', 1, 69 * MIN, 'request_connector', { service: 'Linear', reason: 'To file the five bugs as issues.' }, null);
tool('run_su_stripe', 1, 99 * MIN, 'request_connector', { service: 'Stripe', reason: 'To match the refund emails to refunds in Stripe.' }, null);
tool('run_su_skill', 1, 129 * MIN, 'list_skills', { search: 'customer reply' }, { inLibrary: [{ name: 'customer-reply' }] });
tool('run_su_skill', 2, 129 * MIN - 3_000, 'attach_skill', { skill: 'customer-reply' }, null);

const skill = skillLibrary([]).find((e) => e.slug === 'customer-reply');

const card = (
  id: string,
  runId: string,
  threadId: string,
  intention: string,
  target: string,
  detail: string,
  agoMs: number,
  decided?: { state: Approval['state']; agoMs: number },
): Approval => ({
  id,
  runId,
  threadId,
  botId: BOT,
  requestId: `rq_${id}`,
  kind: 'setup',
  intention,
  target,
  detail,
  detailJson: JSON.stringify({ kind: 'setup', server: null, readOnly: false, canRememberForSession: false }),
  state: decided?.state ?? 'pending',
  initiator: 'person',
  decidedBy: decided ? 'person' : null,
  rememberRule: null,
  decidedAt: decided ? at(decided.agoMs) : null,
  createdAt: at(agoMs),
});

const connectHow = 'Connect it here. Inbox Triage never sees the sign-in or any key: it is kept encrypted on this computer. Once it is connected, Inbox Triage has it and carries on by itself.';

export const SETUP_APPROVALS: Approval[] = [
  card(
    'apr_su_notion',
    'run_su_notion',
    'th_su_notion',
    'Connect Notion',
    `request_connector:connect:${SETUP_SIGNIN_KIND}`,
    `To build the launch-week pages in your roadmap.\n\n${connectHow}`,
    3 * MIN - 4_000,
  ),
  card(
    'apr_su_done',
    'run_su_done',
    'th_su_done',
    'Connect Notion',
    `request_connector:connect:${SETUP_SIGNIN_KIND}`,
    `To put the meeting notes under Launch.\n\n${connectHow}`,
    40 * MIN,
    { state: 'granted', agoMs: 39 * MIN },
  ),
  card(
    'apr_su_linear',
    'run_su_linear',
    'th_su_linear',
    'Connect Linear',
    'request_connector:connect:linear',
    `To file the five bugs as issues.\n\n${connectHow}`,
    69 * MIN,
  ),
  card(
    'apr_su_stripe',
    'run_su_stripe',
    'th_su_stripe',
    'Give Inbox Triage access to Stripe',
    'request_connector:grant:stripe-hosted',
    'To match the refund emails to refunds in Stripe.\n\nStripe — Northwind is already connected in this workspace. Approve to give it to Inbox Triage; Inbox Triage carries on by itself.',
    99 * MIN,
  ),
  card(
    'apr_su_skill',
    'run_su_skill',
    'th_su_skill',
    'Start using the skill customer-reply',
    'attach_skill:customer-reply',
    `${skill?.title ?? 'Customer reply'} (from the library)\n${skill?.description ?? 'Draft a reply to a customer, in the house voice.'}`,
    129 * MIN - 3_000,
  ),
];

/** What each run says once the card's yes lets it carry on. */
export const SETUP_CONTINUES: Record<string, string> = {
  apr_su_notion:
    'Done: seven pages under **Roadmap → Launch week**, Monday to Sunday, each with its owner and the tasks from the thread. ' +
    'Thursday has no owner yet.',
  apr_su_linear: 'Filed five issues in Linear (NW-412 to NW-416), each linked to the email it came from.',
  apr_su_stripe: 'Four of the seven refund emails already have a refund in Stripe. The other three are listed below with the order and amount.',
  apr_su_skill: 'Drafted seven replies with the Customer reply skill. They are in the canvas for you to check before anything is sent.',
};
