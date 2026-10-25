/**
 * Staged for the "agents need a gate" demo film (2026-10-23), behind
 * `?fixtures=1&secdemo=1`. Not for commit.
 *
 * Repo Watcher is on the preset "Ask before it changes anything". The person
 * asks it to fix the README's install steps and tell #eng. It reads freely,
 * then stops three times: a file write (approved), an install nobody asked for
 * (denied), and a Slack post (approved). Each stop is a real approval card.
 */
import type { Approval, Message, Run, Step, ToolCall } from '@harness/core';

export const SECDEMO = /[?&]secdemo=1(&|$)/.test(globalThis.location?.search ?? '');
export const SEC_THREAD = 'th_secdemo';
const BOT = 'bot_repo';

interface Hooks {
  emit: (event: string, data: unknown) => void;
  later: (ms: number, fn: () => void) => void;
  runs: Run[];
  steps: Step[];
  toolCalls: ToolCall[];
  approvals: Approval[];
  messages: Message[];
}

const README_DIFF = [
  '--- a/README.md',
  '+++ b/README.md',
  '@@ -11,7 +11,7 @@',
  '-You need Node 18 and npm 9.',
  '+You need Node 22 and pnpm 10.',
  ' ',
  ' ```sh',
  '-npm install',
  '-npm run dev',
  '+pnpm install',
  '+pnpm dev',
  ' ```',
].join('\n');

const SLACK_TEXT = 'README install steps now say Node 22 and pnpm 10. Ready for review.';

const REPLY = [
  'Done. The README now says **Node 22** and **pnpm 10**, to match `package.json` and `.nvmrc`.',
  '',
  'I did not install the Markdown linter, as you asked. I posted the note in **#eng**.',
].join('\n');

const READS: Array<{ server: string; tool: string; args: unknown; result: unknown; ms: number }> = [
  { server: 'filesystem', tool: 'read_file', args: { path: 'README.md' }, result: { bytes: 2_184, lines: 74 }, ms: 120 },
  { server: 'filesystem', tool: 'list_directory', args: { path: '.' }, result: { entries: ['.nvmrc', 'README.md', 'docs', 'package.json', 'src'] }, ms: 40 },
  { server: 'filesystem', tool: 'read_file', args: { path: 'package.json' }, result: { engines: { node: '>=22' }, packageManager: 'pnpm@10.28.0' }, ms: 90 },
  { server: 'filesystem', tool: 'search_files', args: { pattern: 'npm install', path: 'docs/' }, result: { matches: 0 }, ms: 210 },
];

export class SecDemo {
  #h: Hooks;
  #run: Run | null = null;
  #reply: Message | null = null;
  #ord = 0;
  #n = 0;

  constructor(h: Hooks) {
    this.#h = h;
  }

  owns(approvalId: string): boolean {
    return approvalId.startsWith('apr_secdemo_');
  }

  #step(kind: Step['kind'], summary: string, call?: { server: string; tool: string; args: unknown; result: unknown; ok?: boolean }, extra: Partial<Step> = {}): void {
    const run = this.#run as Run;
    this.#ord += 1;
    const id = `stp_secdemo_${this.#ord}`;
    const now = new Date().toISOString();
    const step: Step = {
      id,
      runId: run.id,
      ordinal: this.#ord,
      kind,
      summary,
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
      createdAt: now,
      reasoning: null,
      ...extra,
    } as Step;
    const toolCall: ToolCall | null = call
      ? {
          id: `tc_secdemo_${this.#ord}`,
          stepId: id,
          runId: run.id,
          server: call.server,
          tool: call.tool,
          argsJson: JSON.stringify(call.args),
          resultJson: JSON.stringify(call.result),
          isReadOnly: kind === 'tool' && call.tool.startsWith('read') || call.tool.startsWith('search'),
          ok: call.ok ?? true,
          injection: null,
          createdAt: now,
        }
      : null;
    this.#h.steps.push(step);
    if (toolCall) this.#h.toolCalls.push(toolCall);
    this.#h.emit('step.created', { step, toolCall });
  }

  #ask(key: string, a: Omit<Approval, 'id' | 'runId' | 'threadId' | 'botId' | 'requestId' | 'state' | 'initiator' | 'decidedBy' | 'rememberRule' | 'decidedAt' | 'createdAt'>): void {
    const run = this.#run as Run;
    const approval = {
      id: `apr_secdemo_${key}`,
      runId: run.id,
      threadId: SEC_THREAD,
      botId: BOT,
      requestId: `rq_secdemo_${key}`,
      state: 'pending',
      initiator: 'person',
      decidedBy: null,
      rememberRule: null,
      decidedAt: null,
      createdAt: new Date().toISOString(),
      ...a,
    } as Approval;
    this.#h.approvals.push(approval);
    run.status = 'awaiting_approval';
    this.#h.emit('run.updated', { run });
    this.#h.emit('approval.requested', { approval });
  }

  /** The person's message on the staged thread starts the run. */
  start(n: number, body: string): { human: Message; reply: Message; run: Run } {
    this.#n = n;
    const now = new Date().toISOString();
    const base = { threadId: SEC_THREAD, handoffFromBotId: null, askedBotId: null, refusal: null, parentId: null, triggerDepth: 0 };
    const human: Message = { ...base, id: `msg_secdemo_h${n}`, authorKind: 'human', authorId: 'user', bodyMd: body, createdAt: now };
    const reply: Message = { ...base, id: `msg_secdemo_b${n}`, authorKind: 'bot', authorId: BOT, bodyMd: '', createdAt: now };
    this.#h.messages.push(human, reply);
    const run = {
      id: `run_secdemo_${n}`,
      messageId: reply.id,
      threadId: SEC_THREAD,
      botId: BOT,
      status: 'running',
      prompt: body,
      error: null,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      costUsd: 0,
      startedAt: now,
      endedAt: null,
      routineId: null,
      initiator: 'person',
      client: null,
    } as Run;
    this.#h.runs.push(run);
    this.#run = run;
    this.#reply = reply;
    const { later, emit } = this.#h;
    later(30, () => {
      emit('message.created', { message: reply });
      emit('run.updated', { run });
    });
    READS.forEach((r, i) =>
      later(900 + i * 750, () => {
        this.#cost(0.0021, 1_900, 70, 4_800);
        emit('run.updated', { run });
        this.#step('tool', `${r.server}/${r.tool}`, r);
      }),
    );
    later(900 + READS.length * 750 + 300, () => {
      this.#cost(0.0034, 2_200, 130, 3_000);
      this.#step('tool', 'filesystem/write_file', { server: 'filesystem', tool: 'write_file', args: { path: 'README.md' }, result: null, ok: null as unknown as boolean });
      this.#ask('write', {
        kind: 'write',
        intention: 'Update the install steps in the README to Node 22 and pnpm 10',
        target: 'README.md',
        detail: README_DIFF,
        detailJson: JSON.stringify({ kind: 'write', server: null, target: 'README.md', readOnly: false, canRememberForSession: false }),
      });
    });
    return { human, reply, run };
  }

  #cost(usd: number, tin: number, tout: number, cached: number): void {
    const run = this.#run as Run;
    run.costUsd += usd;
    run.tokensIn += tin;
    run.tokensOut += tout;
    run.tokensCached += cached;
  }

  decide(approvalId: string, decision: 'approve_once' | 'approve_for_session' | 'deny'): void {
    const { approvals, emit, later } = this.#h;
    const approval = approvals.find((a) => a.id === approvalId);
    const run = this.#run;
    if (!approval || !run) return;
    approval.state = decision === 'deny' ? 'denied' : 'granted';
    approval.decidedBy = 'person';
    approval.decidedAt = new Date().toISOString();
    emit('approval.resolved', { approval });
    // The call that asked now ends: done on a yes, refused on a no.
    const asked = [...this.#h.toolCalls].reverse().find((t) => t.runId === run.id && t.ok === null);
    if (asked) {
      asked.ok = decision !== 'deny';
      asked.resultJson = JSON.stringify(decision === 'deny' ? { denied: 'I didn’t ask for an install.' } : { ok: true });
      const step = this.#h.steps.find((s) => s.id === asked.stepId);
      if (step) emit('step.updated', { step, toolCall: asked });
    }
    run.status = 'running';
    emit('run.updated', { run });

    if (approval.id === 'apr_secdemo_write') {
      later(600, () => {
        this.#cost(0.0061, 4_100, 260, 23_000);
        this.#step('tool', 'builtin/shell', { server: 'builtin', tool: 'shell', args: { command: 'npm install --save-dev markdownlint-cli2' }, result: null, ok: null as unknown as boolean });
        this.#ask('shell', {
          kind: 'shell',
          intention: 'Install a Markdown linter to check the README',
          target: 'npm',
          detail: 'npm install --save-dev markdownlint-cli2',
          detailJson: JSON.stringify({ kind: 'shell', server: null, target: 'npm', readOnly: false, canRememberForSession: true }),
        });
      });
    } else if (approval.id === 'apr_secdemo_shell') {
      emit('notice', { level: 'info', message: 'Denied. The agent was told why and will adapt.' });
      later(900, () => {
        this.#cost(0.0049, 3_600, 210, 24_500);
        this.#step('tool', 'slack/post_message', { server: 'slack', tool: 'post_message', args: { channel: '#eng', text: SLACK_TEXT }, result: null, ok: null as unknown as boolean });
        this.#ask('slack', {
          kind: 'mcp',
          intention: 'Tell #eng the README install steps are fixed',
          target: 'slack/post_message',
          detail: JSON.stringify({ channel: '#eng', text: SLACK_TEXT }, null, 2),
          detailJson: JSON.stringify({ kind: 'mcp', server: 'slack', target: 'slack/post_message', readOnly: false, canRememberForSession: false }),
        });
      });
    } else {
      this.#finish();
    }
  }

  #finish(): void {
    const { emit, later } = this.#h;
    const run = this.#run as Run;
    const reply = this.#reply as Message;
    const words = REPLY.match(/\S+\s*/g) ?? [REPLY];
    const per = 4;
    for (let i = 0; i < words.length; i += per) {
      const text = words.slice(i, i + per).join('');
      later(500 + (i / per) * 70, () => {
        reply.bodyMd += text;
        emit('message.delta', { messageId: reply.id, threadId: SEC_THREAD, text });
      });
    }
    later(500 + Math.ceil(words.length / per) * 70 + 250, () => {
      this.#cost(0.0042, 2_900, 120, 26_000);
      this.#step('message', 'Answer the question', undefined, {
        model: 'claude-sonnet-5',
        tokensIn: run.tokensIn,
        tokensOut: run.tokensOut,
        tokensCached: run.tokensCached,
        costUsd: run.costUsd,
        costBasis: 'metered',
      } as Partial<Step>);
      run.status = 'done';
      run.endedAt = new Date().toISOString();
      run.route = { engine: 'lobstack', model: 'claude-sonnet-5', requested: 'auto', routed: true, tier: 'standard', complexity: 22, tools: 7, requestId: `req_sd${this.#n}` };
      emit('run.updated', { run });
      emit('message.updated', { message: reply });
    });
  }
}
