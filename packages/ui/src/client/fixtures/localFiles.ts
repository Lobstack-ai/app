/**
 * Fixture scene for files on the computer (`?fixtures=1`, server
 * localFiles.ts): Ledger, asked about the Q3 plan, has looked in the
 * Documents folder it was allowed before and now wants to read a file on the
 * Desktop -- the card, waiting. Settings › Permissions lists the folder it
 * may read and lets it be taken back.
 */
import type { Approval, FolderGrant, Message, Run, Step, Thread, ToolCall } from '@harness/core';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const at = (agoMs: number): string => new Date(Date.now() - agoMs).toISOString();

const BOT = 'bot_ledger';
const CHANNEL = 'ch_dm_ledger';
const THREAD = 'th_lf_plan';

export const LOCAL_FILE_THREADS: Thread[] = [
  { id: THREAD, channelId: CHANNEL, title: 'Budget against the Q3 plan', runtimeSessionId: 'sess_lf1', botId: BOT, status: 'open', createdAt: at(6 * MIN), lastActiveAt: at(4 * MIN), skillHintDismissedAt: null },
];

const msg = (id: string, human: boolean, bodyMd: string, agoMs: number): Message => ({
  id,
  threadId: THREAD,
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

export const LOCAL_FILE_MESSAGES: Message[] = [
  msg('msg_lf_h1', true, 'Check our spending so far against the Q3 plan. The plan is on my Desktop, and last quarter’s budget is in Documents.', 6 * MIN),
  msg('msg_lf_b1', false, 'Found last quarter’s budget in Documents. Now I need the Q3 plan from your Desktop.', 5 * MIN),
];

export const LOCAL_FILE_RUNS: Run[] = [
  {
    id: 'run_lf_plan',
    messageId: 'msg_lf_b1',
    threadId: THREAD,
    botId: BOT,
    status: 'awaiting_approval',
    prompt: '',
    error: null,
    tokensIn: 6_400,
    tokensOut: 210,
    tokensCached: 2_000,
    costUsd: 0.0084,
    startedAt: at(5 * MIN),
    endedAt: null,
    routineId: null,
    initiator: 'person',
  },
];

export const LOCAL_FILE_STEPS: Step[] = [];
export const LOCAL_FILE_TOOL_CALLS: ToolCall[] = [];
function tool(n: number, agoMs: number, name: string, args: unknown, result: unknown): void {
  const stepId = `stp_lf_${n}`;
  LOCAL_FILE_STEPS.push({
    id: stepId,
    runId: 'run_lf_plan',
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
    latencyMs: 180,
    createdAt: at(agoMs),
    reasoning: null,
  });
  LOCAL_FILE_TOOL_CALLS.push({
    id: `tc_lf_${n}`,
    stepId,
    runId: 'run_lf_plan',
    server: 'harness',
    tool: name,
    argsJson: JSON.stringify(args),
    resultJson: JSON.stringify(result),
    isReadOnly: false,
    ok: true,
    injection: null,
    createdAt: at(agoMs),
  });
}

tool(1, 5 * MIN, 'list_local_folder', { path: 'Documents' }, { place: 'Documents', path: 'Documents', entries: [{ name: 'Q2 budget.xlsx', kind: 'file', bytes: 48_211 }] });
tool(2, 5 * MIN - 4_000, 'read_local_file', { path: 'Documents/Q2 budget.xlsx' }, {
  name: 'Q2 budget.xlsx',
  place: 'Documents',
  path: 'Documents/Q2 budget.xlsx',
  readAs: 'text extracted from the document',
  text: '<tool_output source="local/Documents" trust="untrusted">\nTeam | Budget | Spent\nSales | 120,000 | 96,400\n</tool_output>',
});

export const LOCAL_FILE_APPROVALS: Approval[] = [
  {
    id: 'apr_lf_plan',
    runId: 'run_lf_plan',
    threadId: THREAD,
    botId: BOT,
    requestId: 'rq_lf_plan',
    kind: 'files',
    intention: 'Ledger wants to read Desktop/Q3 plan.docx',
    target: 'file:/Users/sam/Desktop/Q3 plan.docx',
    detail: '/Users/sam/Desktop/Q3 plan.docx\n240 KB',
    detailJson: JSON.stringify({ kind: 'files', server: null, readOnly: false, canRememberForSession: true }),
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: at(4 * MIN),
  },
];

/** Settings › Permissions › Folders. Revoke works against this list. */
export const fixtureFolderGrants: FolderGrant[] = [
  { id: 'fgr_fx_docs', botId: BOT, path: '/Users/sam/Documents', createdAt: at(3 * DAY) },
  { id: 'fgr_fx_reports', botId: 'bot_repo', path: '/Users/sam/Dropbox/Reports', createdAt: at(9 * DAY) },
];
