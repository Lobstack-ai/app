/**
 * Receipts from outside agents, and from a team that mixes them (Track C,
 * "every agent, the same receipt"): Repo Watcher on Claude, Codex, Copilot
 * and Hermes, each run with its own program's calls as the engine records
 * them (server `acp:<agent>`, the agent's own tool name or the protocol's
 * kind, the title, paths, command and diff), each change asked about and
 * approved; and a #ops team answer where Ledger leads on Lobstack and Repo
 * Watcher does its part on Claude.
 *
 * The shapes are the ones real turns produced (runtime
 * __fixtures__/recorded/*.json). All a few days old, so no agent's DM or
 * channel opens on them, and the Approvals page keeps its own receipts.
 */
import type { Approval, Step } from '@harness/core';
import type { Into } from './departments.js';

const DAY = 24 * 60 * 60_000;

export const AGENT_RECEIPT_RUNS = {
  'claude-code': 'run_rcpt_claude',
  codex: 'run_rcpt_codex',
  copilot: 'run_rcpt_copilot',
  hermes: 'run_rcpt_hermes',
} as const;
export const TEAM_RECEIPT_RUN = 'run_rcpt_team_lead';
export const TEAM_RECEIPT_PART = 'run_rcpt_team_part';

interface FixtureCall {
  /** The agent's own name for the call, or the protocol's kind. */
  tool: string;
  server?: string;
  args: Record<string, unknown>;
  result: unknown;
  readOnly?: boolean;
  ok?: boolean;
  /** Seconds into the run. */
  at: number;
  ms: number;
  ask?: { kind: Approval['kind']; intention: string; target: string; detail: string };
}

interface FixtureRun {
  runId: string;
  threadId: string;
  channelId: string;
  botId: string;
  /** What the run's model steps name: `acp:<agent>`, or a Lobstack model. */
  model: string;
  title: string;
  prompt: string;
  reply: string;
  daysAgo: number;
  seconds: number;
  costUsd: number;
  calls: FixtureCall[];
  /** A part of a team answer: the lead's message. */
  partOf?: string;
  handoffFromBotId?: string;
  /** The thread already exists (a team part runs in the lead's). */
  sameThread?: boolean;
  messageId?: string;
}

const diffNew = (path: string, text: string): string => `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${text.split('\n').length} @@\n${text.split('\n').map((l) => `+${l}`).join('\n')}\n`;
const diffEdit = (path: string, before: string, after: string): string => `--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-${before}\n+${after}\n`;

function seedRun(into: Into, r: FixtureRun): void {
  const { iso } = into;
  const asked = r.daysAgo * DAY;
  const start = asked - 1_000;
  const end = start - r.seconds * 1000;
  const messageId = r.messageId ?? `msg_${r.runId}`;
  if (!r.sameThread) {
    into.threads.push({
      id: r.threadId,
      channelId: r.channelId,
      title: r.title,
      runtimeSessionId: `sess_${r.runId}`,
      botId: r.botId,
      status: 'open',
      createdAt: iso(asked),
      lastActiveAt: iso(end),
      skillHintDismissedAt: null,
    });
    into.messages.push({
      id: `msg_${r.runId}_ask`,
      threadId: r.threadId,
      authorKind: 'human',
      authorId: 'user',
      bodyMd: r.prompt,
      handoffFromBotId: null,
      askedBotId: null,
      refusal: null,
      parentId: null,
      triggerDepth: 0,
      createdAt: iso(asked),
    });
  }
  into.messages.push({
    id: messageId,
    threadId: r.threadId,
    authorKind: 'bot',
    authorId: r.botId,
    bodyMd: r.reply,
    handoffFromBotId: r.handoffFromBotId ?? null,
    askedBotId: null,
    refusal: null,
    parentId: r.partOf ?? null,
    triggerDepth: r.partOf ? 1 : 0,
    ...(r.partOf ? { partOf: r.partOf } : {}),
    createdAt: iso(end),
  });
  const template = into.runs.find((x) => x.status === 'done') ?? into.runs[0]!;
  const outside = r.model.startsWith('acp:');
  into.runs.push({
    ...template,
    id: r.runId,
    messageId,
    threadId: r.threadId,
    botId: r.botId,
    status: 'done',
    prompt: r.prompt,
    error: null,
    tokensIn: outside ? 0 : 5_200,
    tokensOut: outside ? 0 : 410,
    tokensCached: outside ? 0 : 12_000,
    costUsd: r.costUsd,
    startedAt: iso(start),
    endedAt: iso(end),
    routineId: null,
    initiator: r.partOf ? 'handoff' : 'person',
    client: null,
    route: { engine: outside ? 'acp' : 'lobstack', model: r.model },
  });
  const blank = {
    runId: r.runId,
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
    reasoning: null,
  } satisfies Partial<Step>;
  into.steps.push({
    ...blank,
    id: `stp_${r.runId}_0`,
    ordinal: 0,
    kind: 'think',
    summary: 'Thinking',
    model: r.model,
    tokensIn: outside ? 0 : 5_200,
    tokensOut: outside ? 0 : 410,
    tokensCached: outside ? 0 : 12_000,
    costUsd: r.costUsd,
    costBasis: outside ? 'unpriced' : 'metered',
    latencyMs: 1_800,
    createdAt: iso(start - 500),
  });
  r.calls.forEach((c, i) => {
    const stepId = `stp_${r.runId}_${i + 1}`;
    const callId = `tc_${r.runId}_${i + 1}`;
    const server = c.server ?? (outside ? r.model : 'lobstack');
    into.steps.push({ ...blank, id: stepId, ordinal: i + 1, kind: 'tool', summary: `${server}/${c.tool}`, latencyMs: c.ms * 1000, createdAt: iso(start - c.at * 1000) });
    into.toolCalls.push({
      id: callId,
      stepId,
      runId: r.runId,
      server,
      tool: c.tool,
      argsJson: JSON.stringify(c.args),
      resultJson: JSON.stringify(c.result),
      isReadOnly: c.readOnly ?? false,
      ok: c.ok ?? true,
      injection: null,
      createdAt: iso(start - c.at * 1000),
    });
    if (c.ask) {
      into.approvals.push({
        id: `apr_${r.runId}_${i + 1}`,
        runId: r.runId,
        threadId: r.threadId,
        botId: r.botId,
        requestId: `rq_${r.runId}_${i + 1}`,
        kind: c.ask.kind,
        intention: c.ask.intention,
        target: c.ask.target,
        detail: c.ask.detail,
        detailJson: JSON.stringify({ kind: c.ask.kind, server, reason: null, fingerprint: null, toolCallId: callId }),
        state: 'granted',
        initiator: 'person',
        decidedBy: 'person',
        decidedByName: null,
        rememberRule: null,
        decidedAt: iso(start - c.at * 1000 - 3_000),
        createdAt: iso(start - c.at * 1000 - 200),
      });
    }
  });
  into.steps.push({ ...blank, id: `stp_${r.runId}_reply`, ordinal: r.calls.length + 1, kind: 'message', summary: r.reply.split('\n')[0]!.slice(0, 80), latencyMs: 0, createdAt: iso(end + 400) });
}

export function seedAgentReceipts(into: Into): void {
  const repo = 'bot_repo';
  if (!into.bots.some((b) => b.id === repo) || !into.bots.some((b) => b.id === 'bot_ledger')) return;
  const eng = into.channels.find((c) => c.id === 'ch_eng')?.id;
  const ops = into.channels.find((c) => c.id === 'ch_ops')?.id;
  if (!eng || !ops) return;
  const reply = 'Done — the change is in your working copy, and the tests pass.';

  seedRun(into, {
    runId: AGENT_RECEIPT_RUNS['claude-code'],
    threadId: 'th_rcpt_claude',
    channelId: eng,
    botId: repo,
    model: 'acp:claude-code',
    title: 'Fix the date test',
    prompt: 'The date test fails on the first of the month. Fix it.',
    reply,
    daysAgo: 4,
    seconds: 38,
    costUsd: 0,
    calls: [
      { tool: 'Read', args: { title: 'Read src/dates.ts', paths: ['src/dates.ts'] }, result: 'src/dates.ts (1,204 characters)', readOnly: true, at: 3, ms: 1 },
      {
        tool: 'Edit',
        args: { title: 'Edit src/dates.ts', paths: ['src/dates.ts'], diff: diffEdit('src/dates.ts', 'return d.getDate() - 1;', 'return d.getDate();') },
        result: 'Edited src/dates.ts',
        at: 9,
        ms: 2,
        ask: { kind: 'write', intention: 'Edit src/dates.ts', target: 'src/dates.ts', detail: diffEdit('src/dates.ts', 'return d.getDate() - 1;', 'return d.getDate();') },
      },
      {
        tool: 'Bash',
        args: { title: 'npm test', command: 'npm test' },
        result: '42 passing',
        at: 18,
        ms: 14,
        ask: { kind: 'shell', intention: 'npm test', target: 'npm test', detail: 'npm test' },
      },
    ],
  });

  seedRun(into, {
    runId: AGENT_RECEIPT_RUNS.codex,
    threadId: 'th_rcpt_codex',
    channelId: eng,
    botId: repo,
    model: 'acp:codex',
    title: 'Add a setup section to the README',
    prompt: 'Add a short “Getting set up” section to the README.',
    reply: 'Added “Getting set up” to the README, with the three commands a new person runs first.',
    daysAgo: 5,
    seconds: 21,
    costUsd: 0,
    calls: [
      {
        tool: 'edit',
        args: { title: 'Editing files', paths: ['README.md'], diff: diffEdit('README.md', '## Usage', '## Getting set up') },
        result: '',
        at: 6,
        ms: 3,
        ask: { kind: 'write', intention: 'Edit files', target: 'README.md', detail: diffEdit('README.md', '## Usage', '## Getting set up') },
      },
    ],
  });

  seedRun(into, {
    runId: AGENT_RECEIPT_RUNS.copilot,
    threadId: 'th_rcpt_copilot',
    channelId: eng,
    botId: repo,
    model: 'acp:copilot',
    title: 'Rename the config option',
    prompt: 'Rename the `retries` option to `maxRetries` everywhere.',
    reply: 'Renamed `retries` to `maxRetries` in the code, the docs and the example config. The tests pass.',
    daysAgo: 6,
    seconds: 52,
    costUsd: 0,
    calls: [
      { tool: 'search', args: { title: 'Search for retries' }, result: '3 files', readOnly: true, at: 3, ms: 1 },
      {
        tool: 'edit',
        args: { title: 'Edit 3 files', paths: ['src/config.ts', 'docs/config.md', 'example.config.json'] },
        result: '',
        at: 12,
        ms: 4,
        ask: { kind: 'write', intention: 'Edit src/config.ts, docs/config.md, example.config.json', target: 'src/config.ts, docs/config.md, example.config.json', detail: '3 files' },
      },
      {
        tool: 'execute',
        args: { title: 'Run pnpm test', command: 'pnpm test' },
        result: '1 passing',
        at: 30,
        ms: 18,
        ask: { kind: 'shell', intention: 'Run pnpm test', target: 'pnpm test', detail: 'pnpm test' },
      },
    ],
  });

  seedRun(into, {
    runId: AGENT_RECEIPT_RUNS.hermes,
    threadId: 'th_rcpt_hermes',
    channelId: eng,
    botId: repo,
    model: 'acp:hermes',
    title: 'Write up the release notes',
    prompt: 'Write release notes for 2.4 from the merged changes.',
    reply: 'The release notes for 2.4 are in docs/releases/2.4.md: four fixes and the new export.',
    daysAgo: 7,
    seconds: 44,
    costUsd: 0,
    calls: [
      { tool: 'read', args: { title: 'read: CHANGELOG.md', paths: ['CHANGELOG.md'] }, result: 'CHANGELOG.md', readOnly: true, at: 4, ms: 1 },
      {
        tool: 'edit',
        args: { title: 'write: docs/releases/2.4.md', paths: ['docs/releases/2.4.md'], diff: diffNew('docs/releases/2.4.md', '# 2.4\n\n- Export to CSV') },
        result: '',
        at: 16,
        ms: 2,
        ask: { kind: 'write', intention: 'Edit: docs/releases/2.4.md', target: 'docs/releases/2.4.md', detail: diffNew('docs/releases/2.4.md', '# 2.4\n\n- Export to CSV') },
      },
    ],
  });

  /* A team answer in #ops: Ledger leads on Lobstack, Repo Watcher does its part on Claude. */
  const leadMessage = `msg_${TEAM_RECEIPT_RUN}`;
  seedRun(into, {
    runId: TEAM_RECEIPT_RUN,
    threadId: 'th_rcpt_team',
    channelId: ops,
    botId: 'bot_ledger',
    model: 'auto',
    title: 'November close pack',
    prompt: '@Ledger and @Repo Watcher put together the November close pack: the numbers, and the script that exports them.',
    reply: 'The November close pack is ready: the summary table, and Repo Watcher fixed the export script so the numbers come out right. I posted it to #ops.',
    daysAgo: 3,
    seconds: 96,
    costUsd: 0.0317,
    calls: [
      { tool: 'query_table', args: { table: 'Ledger', month: '2026-11' }, result: { rows: 214 }, readOnly: true, at: 4, ms: 1 },
      { tool: 'split_work', args: { tasks: [{ bot: 'Repo Watcher', task: 'Fix the export script so November totals match' }] }, result: { ok: true }, at: 8, ms: 60 },
      {
        tool: 'post_to_channel',
        args: { channel: 'ops', document: 'November close pack' },
        result: { posted: true },
        at: 80,
        ms: 1,
        ask: { kind: 'mcp', intention: 'Post “November close pack” to #ops', target: 'lobstack/post_to_channel', detail: '{ "channel": "ops" }' },
      },
    ],
    messageId: leadMessage,
  });
  seedRun(into, {
    runId: TEAM_RECEIPT_PART,
    threadId: 'th_rcpt_team',
    channelId: ops,
    botId: repo,
    model: 'acp:claude-code',
    title: 'November close pack',
    prompt: 'Fix the export script so November totals match',
    reply: 'Fixed: the export skipped the last day of the month. The totals now match the ledger.',
    daysAgo: 3 - 9 / (24 * 3600),
    seconds: 55,
    costUsd: 0,
    sameThread: true,
    partOf: leadMessage,
    handoffFromBotId: 'bot_ledger',
    calls: [
      {
        tool: 'Edit',
        args: { title: 'Edit scripts/export.ts', paths: ['scripts/export.ts'], diff: diffEdit('scripts/export.ts', 'day < last', 'day <= last') },
        result: '',
        at: 10,
        ms: 2,
        ask: { kind: 'write', intention: 'Edit scripts/export.ts', target: 'scripts/export.ts', detail: diffEdit('scripts/export.ts', 'day < last', 'day <= last') },
      },
      {
        tool: 'Bash',
        args: { title: 'npm test', command: 'npm test -- export' },
        result: '6 passing',
        at: 30,
        ms: 12,
        ask: { kind: 'shell', intention: 'npm test -- export', target: 'npm test -- export', detail: 'npm test -- export' },
      },
    ],
  });
}
