/**
 * One agent per part of the business (2026-10-16), for the website's use-case
 * footage. Each one has a single thread that stops where Lobstack is most
 * itself: the agent has done the reading, and the one step that changes
 * something outside the app waits for a person.
 *
 * Every connector named here is one Lobstack can reach today (email goes
 * through Zapier, since Gmail direct is not out yet). The companies and
 * people are made up, like the rest of the Northwind workspace.
 *
 * Engineering and Finance add a thread to Repo Watcher and Ledger rather than
 * a second agent each.
 */
import type { Approval, Bot, Channel, Message, Run, Step, Thread, ToolCall } from '@harness/core';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

interface Into {
  workspaceId: string;
  iso: (msAgo: number) => string;
  bots: Bot[];
  channels: Channel[];
  threads: Thread[];
  messages: Message[];
  runs: Run[];
  steps: Step[];
  toolCalls: ToolCall[];
  approvals: Approval[];
}

interface Call {
  server: string;
  tool: string;
  args: unknown;
  result: unknown;
  latencyMs: number;
  readOnly?: boolean;
}

interface Scene {
  key: string;
  /** A new agent, or an existing one's id to add the thread to. */
  agent: { name: string; role: string; systemPrompt: string; budgetUsd: number } | string;
  title: string;
  ask: string;
  reply: string;
  calls: Call[];
  approval: {
    kind: 'mcp' | 'write';
    server: string | null;
    target: string;
    intention: string;
    detail: string;
  };
  costUsd: number;
  /** When the person asked. The run's steps follow it a few seconds apart. */
  agoMs: number;
  /**
   * How long ago the thread counts as last active, when that must differ from
   * the ask: an agent opens on its most recent thread, and Ledger has to keep
   * opening on its board pack for the /download captures.
   */
  threadAgoMs?: number;
  /* Staged for the X article: what the agent and its run carry. */
  route?: Run['route'];
  connectorIds?: string[];
  skillIds?: string[];
  approvalRules?: Bot['approvalRules'];
  /** A priced model call on the Gateway after the reads, so the run's cost is metered. */
  modelStep?: boolean;
}

const args = (o: unknown) => JSON.stringify(o, null, 2);

const SCENES: Scene[] = [
  {
    key: 'sales',
    agent: {
      name: 'Pipeline',
      role: 'Sales: demo follow-ups, CRM notes and the weekly pipeline',
      systemPrompt: 'You follow up after sales calls from the notes in Notion. Answer what the prospect actually asked.',
      budgetUsd: 15,
    },
    title: 'Follow-ups from yesterday’s demos',
    ask: 'Draft follow-ups for yesterday’s three demos using the call notes.',
    reply: [
      'I read the call notes for **Acme Freight**, **Fabrikam Dental** and **Contoso Bikes** in Notion and drafted a follow-up for each. Nothing has been sent.',
      '',
      '1. **Acme Freight** (Dana Reyes): annual pricing for 40 seats, and the security questionnaire before procurement.',
      '2. **Fabrikam Dental** (Priya Nair): the two-week pilot she asked for, starting Monday.',
      '3. **Contoso Bikes** (Tom Becker): the case study he asked for, and a time for a second call with their CFO.',
      '',
      'Acme’s is first, since they asked for a price:',
      '',
      '> **Subject:** Annual pricing for 40 seats, and the security questionnaire',
      '>',
      '> Hi Dana, thanks for your time yesterday. 40 seats on the annual plan is $19,200 a year, billed once. Send the security questionnaire over and we’ll have it back to you by Friday. Does Thursday at 2pm work to go through it?',
      '>',
      '> Sam',
      '',
      'Approve it below to send. The other two wait behind it.',
    ].join('\n'),
    calls: [
      { server: 'notion-hosted', tool: 'notion-search', args: { query: 'Demo notes Oct 21' }, result: { results: [{ title: 'Demo: Acme Freight' }, { title: 'Demo: Fabrikam Dental' }, { title: 'Demo: Contoso Bikes' }] }, latencyMs: 640, readOnly: true },
      { server: 'notion-hosted', tool: 'notion-fetch', args: { page: 'Demo: Acme Freight' }, result: { title: 'Demo: Acme Freight', excerpt: 'Dana Reyes, Head of Ops. 40 seats. Wants annual pricing. Security questionnaire before procurement.' }, latencyMs: 520, readOnly: true },
      { server: 'notion-hosted', tool: 'notion-fetch', args: { page: 'Demo: Fabrikam Dental' }, result: { title: 'Demo: Fabrikam Dental', excerpt: 'Priya Nair, Practice Manager. Wants a two-week pilot at one clinic first.' }, latencyMs: 480, readOnly: true },
      { server: 'notion-hosted', tool: 'notion-fetch', args: { page: 'Demo: Contoso Bikes' }, result: { title: 'Demo: Contoso Bikes', excerpt: 'Tom Becker, COO. Asked for a case study. CFO to join a second call.' }, latencyMs: 510, readOnly: true },
    ],
    approval: {
      kind: 'mcp',
      server: 'resend',
      target: 'resend/send-email',
      intention: 'Send the follow-up to Dana Reyes at Acme Freight',
      detail: args({
        from: 'Sam Ortiz <sam@northwind.com>',
        to: 'dana@acmefreight.example',
        subject: 'Annual pricing for 40 seats, and the security questionnaire',
        text: 'Hi Dana, thanks for your time yesterday. 40 seats on the annual plan is $19,200 a year, billed once. Send the security questionnaire over and we’ll have it back to you by Friday. Does Thursday at 2pm work to go through it?\n\nSam',
      }),
    },
    costUsd: 0.0186,
    agoMs: 9 * MIN,
    route: { engine: 'lobstack', model: 'claude-sonnet-5', requested: 'auto', routed: true, tier: 'standard', complexity: 6, tools: 9, requestId: 'req_4c81d2a7f9' },
    connectorIds: ['con_resend', 'con_notion'],
    modelStep: true,
    skillIds: [],
    approvalRules: [
      { id: 'rule_sales_send', kind: 'mcp', server: 'resend', tool: 'send-email', decision: 'ask', source: 'tools' },
      { id: 'rule_sales_broadcast', kind: 'mcp', server: 'resend', tool: 'create-broadcast', decision: 'ask', source: 'tools' },
      { id: 'rule_sales_search', kind: 'mcp', server: 'notion-hosted', tool: 'notion-search', decision: 'allow', source: 'tools' },
      { id: 'rule_sales_fetch', kind: 'mcp', server: 'notion-hosted', tool: 'notion-fetch', decision: 'allow', source: 'tools' },
    ],
  },
  {
    key: 'marketing',
    agent: {
      name: 'Campaigns',
      role: 'Marketing: launch posts, the newsletter and the content calendar',
      systemPrompt: 'You turn what shipped into posts people want to read. Plain words, no hype.',
      budgetUsd: 15,
    },
    title: 'Launch post for scheduled routines',
    ask: 'Turn this week’s release notes into a launch post for the blog, and put it on the Notion content calendar for Thursday.',
    reply: [
      'The release has one headline, **scheduled routines**, and three smaller fixes. The post leads with what a routine does for someone on a Monday morning, then the fixes as a short list.',
      '',
      'It is about 450 words. Thursday on the calendar is free, so it goes there as a draft for you to read before it publishes.',
    ].join('\n'),
    calls: [
      { server: 'github', tool: 'get_latest_release', args: { repo: 'northwind/app' }, result: { tag: 'v2.14.0', title: 'Scheduled routines', notes: '4 items' }, latencyMs: 410, readOnly: true },
      { server: 'notion', tool: 'query_database', args: { database: 'Content calendar', filter: { week: 'Oct 19' } }, result: { rows: [{ date: 'Tue Oct 20', title: 'Customer story: Harlow Foods' }] }, latencyMs: 730, readOnly: true },
    ],
    approval: {
      kind: 'mcp',
      server: 'notion',
      target: 'notion/create_page',
      intention: 'Add “Scheduled routines are here” to the content calendar for Thursday',
      detail: args({
        parent: 'Content calendar',
        title: 'Scheduled routines are here',
        properties: { Status: 'Draft', Publish: 'Thu Oct 22', Channel: 'Blog', Owner: 'Mara' },
      }),
    },
    costUsd: 0.0231,
    agoMs: 8 * MIN,
  },
  {
    key: 'support',
    agent: {
      name: 'Help Desk',
      role: 'Support: answers the inbox and flags bugs to engineering',
      systemPrompt: 'You answer support email. Link known bugs to their Linear issue; never promise a date.',
      budgetUsd: 20,
    },
    title: 'Overnight support inbox',
    ask: 'Go through the support inbox from overnight. Answer what you can and tell me anything that looks like a bug.',
    reply: [
      '**14** new emails overnight.',
      '',
      '- **9** are password resets and invoice copies. Replies are drafted.',
      '- **2** are the export timeout. That is already **LIN-482**, so I linked them to it.',
      '- **1** is a customer charged twice in September. Ledger is checking the charge.',
      '',
      'This one first: Sam at Corvid Studio is locked out before a client review this morning.',
    ].join('\n'),
    calls: [
      { server: 'zapier', tool: 'gmail_find_email', args: { query: 'to:support@northwind.io newer_than:12h' }, result: { found: 14 }, latencyMs: 1_480, readOnly: true },
      { server: 'linear', tool: 'search_issues', args: { query: 'export timeout' }, result: { issues: [{ id: 'LIN-482', title: 'CSV export times out over 50k rows', state: 'In Progress' }] }, latencyMs: 560, readOnly: true },
    ],
    approval: {
      kind: 'mcp',
      server: 'zapier',
      target: 'zapier/gmail_reply',
      intention: 'Reply to Sam at Corvid Studio with a reset link',
      detail: args({
        thread: 'Locked out before a client review',
        to: 'sam@corvid.studio',
        body: 'Hi Sam, sorry about that. This reset link works for the next hour.',
      }),
    },
    costUsd: 0.0142,
    agoMs: 7 * MIN,
  },
  {
    key: 'finance',
    agent: 'bot_ledger',
    title: 'September payouts reconciliation',
    ask: 'Reconcile September’s Stripe payouts against the bank feed and tell me anything that doesn’t match.',
    reply: [
      'All **22** September payouts match the bank feed to the cent, except one charge inside them.',
      '',
      'Corvid Studio was charged **$480** twice on September 18, nine seconds apart: same card, same invoice. It looks like a double submit.',
      '',
      'I’d refund the second charge. Nothing else is off.',
    ].join('\n'),
    calls: [
      { server: 'stripe', tool: 'list_payouts', args: { arrival_date: { gte: '2026-09-01', lt: '2026-10-01' } }, result: { count: 22 }, latencyMs: 690, readOnly: true },
      { server: 'builtin', tool: 'read_file', args: { path: 'finance/bank-feed-2026-09.csv' }, result: { rows: 61 }, latencyMs: 40, readOnly: true },
      { server: 'stripe', tool: 'list_charges', args: { customer: 'Corvid Studio', created: '2026-09-18' }, result: { charges: [{ id: 'ch_3Qa…81', amount: 48000 }, { id: 'ch_3Qa…94', amount: 48000 }] }, latencyMs: 520, readOnly: true },
    ],
    approval: {
      kind: 'mcp',
      server: 'stripe',
      target: 'stripe/create_refund',
      intention: 'Refund the duplicate $480 charge to Corvid Studio',
      detail: args({ charge: 'ch_3Qa…94', amount: 48000, currency: 'usd', reason: 'duplicate' }),
    },
    costUsd: 0.0168,
    agoMs: 6 * MIN,
    threadAgoMs: 4 * 60 * MIN + 30 * MIN,
  },
  {
    key: 'ops',
    agent: {
      name: 'Ops',
      role: 'Operations: the weekly report, vendors and on-call handoffs',
      systemPrompt: 'You write the weekly operations report from Linear. Lead with what is late.',
      budgetUsd: 10,
    },
    title: 'Weekly ops report',
    ask: 'Put together this week’s ops report from Linear and post it to #ops.',
    reply: [
      'This week: **31** issues closed, **6** opened, **2** late.',
      '',
      'Late: the warehouse scanner rollout (waiting on the vendor) and the SOC 2 evidence export (owner out until Tuesday). I put both at the top with who can unblock them.',
      '',
      'The post is ready for #ops.',
    ].join('\n'),
    calls: [
      { server: 'linear', tool: 'list_issues', args: { team: 'Operations', updatedAfter: '2026-10-09' }, result: { closed: 31, opened: 6, overdue: 2 }, latencyMs: 820, readOnly: true },
      { server: 'linear', tool: 'get_cycle', args: { team: 'Operations', cycle: 'current' }, result: { name: 'Cycle 42', progress: 0.74 }, latencyMs: 380, readOnly: true },
    ],
    approval: {
      kind: 'mcp',
      server: 'slack',
      target: 'slack/post_message',
      intention: 'Post the weekly ops report to #ops',
      detail: args({
        channel: '#ops',
        text: 'Weekly ops: 31 closed, 6 opened, 2 late (scanner rollout, SOC 2 export).',
      }),
    },
    costUsd: 0.0121,
    agoMs: 5 * MIN,
  },
  {
    key: 'people',
    agent: {
      name: 'People Ops',
      role: 'People: onboarding, time off and the handbook',
      systemPrompt: 'You run onboarding from the checklist in Notion. Every new hire gets a buddy and a first-week plan.',
      budgetUsd: 10,
    },
    title: 'Onboarding for Priya Shah',
    ask: 'Priya Shah starts Monday as a product designer. Set up her first week.',
    reply: [
      'From the onboarding checklist, Priya’s first week has **11** steps: laptop and accounts on Monday, a design-system walkthrough with Lena on Tuesday, and her first critique on Thursday.',
      '',
      'Lena is free Tuesday at 10, so I put the walkthrough there. The checklist goes into Linear as one issue Priya can tick off herself.',
    ].join('\n'),
    calls: [
      { server: 'notion', tool: 'fetch', args: { page: 'Onboarding checklist: Design' }, result: { steps: 11 }, latencyMs: 470, readOnly: true },
      { server: 'calcom', tool: 'get_availability', args: { user: 'lena', date: '2026-10-20' }, result: { free: ['10:00', '14:30'] }, latencyMs: 610, readOnly: true },
    ],
    approval: {
      kind: 'mcp',
      server: 'linear',
      target: 'linear/create_issue',
      intention: 'Create Priya’s first-week checklist in Linear',
      detail: args({
        team: 'People',
        title: 'Onboarding: Priya Shah, Product Designer',
        assignee: 'priya',
        dueDate: '2026-10-23',
        description: 'Tue 10:00 walkthrough with Lena; Thu first critique.',
      }),
    },
    costUsd: 0.0097,
    agoMs: 4 * MIN,
  },
  {
    key: 'legal',
    agent: {
      name: 'Counsel',
      role: 'Legal: contract review against the company playbook',
      systemPrompt: 'You review contracts against legal/playbook.md. Flag what departs from it; you are not a lawyer and say so when it matters.',
      budgetUsd: 20,
    },
    title: 'Acme MSA redlines',
    ask: 'Acme sent the MSA back with redlines. Check them against our playbook and draft our response.',
    reply: [
      'Acme made **7** changes. Five are within the playbook and I accepted them.',
      '',
      'Two are not: they raised the liability cap to **3×** fees (the playbook stops at 12 months of fees) and dropped the 30-day cure period. The response holds both, with the playbook’s wording.',
      '',
      'It is a summary for you to check, not legal advice.',
    ].join('\n'),
    calls: [
      { server: 'builtin', tool: 'read_file', args: { path: 'contracts/acme-msa-redline.docx' }, result: { changes: 7 }, latencyMs: 60, readOnly: true },
      { server: 'builtin', tool: 'read_file', args: { path: 'legal/playbook.md' }, result: { sections: 14 }, latencyMs: 30, readOnly: true },
    ],
    approval: {
      kind: 'write',
      server: null,
      target: 'contracts/acme-msa-response.md',
      intention: 'Write our response to Acme’s redlines',
      detail: [
        '--- a/contracts/acme-msa-response.md',
        '+++ b/contracts/acme-msa-response.md',
        '@@ -0,0 +1,14 @@',
        '+# Acme MSA: our response to the redlines',
        '+',
        '+Accepted: 2.3, 4.1, 6.2, 9.4 and 11.1.',
        '+',
        '+## 8.2 Limitation of liability',
        '+',
        '+We can’t accept 3× fees. Our cap is the fees paid in the',
        '+12 months before the claim, which matches the market for',
        '+an agreement of this size.',
        '+',
        '+## 10.3 Termination for breach',
        '+',
        '+We’d keep the 30-day cure period: either side gets',
        '+notice and a chance to fix a breach before termination.',
      ].join('\n'),
    },
    costUsd: 0.0274,
    agoMs: 3 * MIN + 30_000,
  },
  {
    /* Repo Watcher's own thread, older than its Fastify one so it does not
       become the thread the agent opens on (other captures rely on that). */
    key: 'engineering',
    agent: 'bot_repo',
    title: 'Retry 429s in the billing client',
    ask: 'The billing client gives up on the first 429 from Stripe. Make it back off and retry, and add a test.',
    reply: [
      '`billingClient.request` throws on a **429** straight away, which is why last night’s payout sync failed twice.',
      '',
      'The change retries a 429 up to **3** times, waiting as long as `Retry-After` says, and adds a test that fakes two 429s and then a 200. It touches **2** files.',
    ].join('\n'),
    calls: [
      { server: 'github', tool: 'search_code', args: { q: 'billingClient.request repo:northwind/api-gateway' }, result: { total_count: 3 }, latencyMs: 540, readOnly: true },
      { server: 'github', tool: 'get_file_contents', args: { path: 'services/billing/src/client.ts' }, result: { lines: 88 }, latencyMs: 380, readOnly: true },
    ],
    approval: {
      kind: 'write',
      server: null,
      target: '2 files in services/billing',
      intention: 'Retry 429s from Stripe with backoff, and test it',
      detail: [
        '--- a/services/billing/src/client.ts',
        '+++ b/services/billing/src/client.ts',
        '@@ -41,7 +41,12 @@',
        '   const res = await fetch(url, init);',
        '-  if (!res.ok) throw new BillingError(res);',
        '+  if (res.status === 429 && attempt < 3) {',
        '+    const wait = Number(res.headers.get(\'retry-after\') ?? 1);',
        '+    await sleep(wait * 1000);',
        '+    return request(url, init, attempt + 1);',
        '+  }',
        '+  if (!res.ok) throw new BillingError(res);',
        '   return res.json();',
      ].join('\n'),
    },
    costUsd: 0.0212,
    agoMs: 12 * MIN,
  },
];

/** Add every scene to the workspace. */
export function seedDepartments(into: Into): void {
  const { iso } = into;
  const template = into.bots.find((b) => b.id === 'bot_ledger')!;
  const runTemplate = into.runs[0]!;
  for (const s of SCENES) {
    let botId: string;
    let channelId: string;
    if (typeof s.agent === 'string') {
      botId = s.agent;
      channelId = into.channels.find((c) => c.kind === 'dm' && c.memberBotIds.includes(botId))!.id;
    } else {
      botId = `bot_${s.key}`;
      channelId = `ch_dm_${s.key}`;
      into.bots.push({
        ...template,
        id: botId,
        name: s.agent.name,
        role: s.agent.role,
        systemPrompt: s.agent.systemPrompt,
        profileMd: '',
        connectorIds: s.connectorIds ?? [],
        skillIds: s.skillIds ?? [],
        approvalRules: s.approvalRules ?? [],
        toolsOff: [],
        approvalPolicy: 'ask_on_write',
        budgetUsd: s.agent.budgetUsd,
        repoId: null,
        billTo: null,
        avatar: null,
        archived: false,
        createdAt: iso(30 * DAY),
        updatedAt: iso(3 * DAY),
      });
      into.channels.push({
        id: channelId,
        workspaceId: into.workspaceId,
        kind: 'dm',
        name: s.agent.name,
        memberBotIds: [botId],
        archived: false,
        createdAt: iso(30 * DAY),
      });
    }
    const threadId = `th_dept_${s.key}`;
    const runId = `run_dept_${s.key}`;
    const asked = s.agoMs;
    const answered = s.agoMs - 40_000;
    into.threads.push({
      id: threadId,
      channelId,
      title: s.title,
      runtimeSessionId: `sess_dept_${s.key}`,
      botId,
      status: 'open',
      createdAt: iso(Math.max(asked, s.threadAgoMs ?? 0)),
      lastActiveAt: iso(s.threadAgoMs ?? answered),
      skillHintDismissedAt: null,
    });
    const base = { threadId, handoffFromBotId: null, askedBotId: null, refusal: null, parentId: null, triggerDepth: 0 };
    into.messages.push(
      { ...base, id: `msg_dept_${s.key}_1`, authorKind: 'human', authorId: 'user', bodyMd: s.ask, createdAt: iso(asked) },
      { ...base, id: `msg_dept_${s.key}_2`, authorKind: 'bot', authorId: botId, bodyMd: s.reply, createdAt: iso(answered) },
    );
    into.runs.push({
      ...runTemplate,
      id: runId,
      messageId: `msg_dept_${s.key}_2`,
      threadId,
      botId,
      status: 'awaiting_approval',
      prompt: s.ask,
      error: null,
      /* Roughly what a Sonnet-class call costing `costUsd` reads and writes. */
      tokensIn: Math.round(s.costUsd * 300_000),
      tokensOut: Math.round(s.costUsd * 22_000),
      tokensCached: Math.round(s.costUsd * 900_000),
      costUsd: s.costUsd,
      startedAt: iso(asked),
      endedAt: null,
      routineId: null,
      initiator: 'person',
      client: null,
      ...(s.route ? { route: s.route } : {}),
    });
    s.calls.forEach((c, i) => {
      const stepId = `stp_dept_${s.key}_${i + 1}`;
      const at = iso(asked - 4_000 - i * 6_000);
      into.steps.push({
        id: stepId,
        runId,
        ordinal: i + 1,
        kind: 'tool',
        summary: `${c.server}/${c.tool}`,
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
        latencyMs: c.latencyMs,
        createdAt: at,
        reasoning: null,
      });
      into.toolCalls.push({
        id: `tc_dept_${s.key}_${i + 1}`,
        stepId,
        runId,
        server: c.server,
        tool: c.tool,
        argsJson: JSON.stringify(c.args),
        resultJson: JSON.stringify(c.result),
        isReadOnly: c.readOnly ?? false,
        ok: true,
        injection: null,
        createdAt: at,
      });
    });
    if (s.modelStep) {
      const n = s.calls.length + 1;
      into.steps.push({
        id: `stp_dept_${s.key}_${n}`,
        runId,
        ordinal: n,
        kind: 'think',
        summary: 'Model call',
        model: s.route?.model ?? 'claude-sonnet-5',
        tokensIn: Math.round(s.costUsd * 300_000),
        tokensOut: Math.round(s.costUsd * 22_000),
        tokensCached: Math.round(s.costUsd * 900_000),
        costUsd: s.costUsd,
        costBasis: 'metered',
        savingsUsd: null,
        baselineModel: null,
        baselineReason: null,
        baselineCostUsd: null,
        latencyMs: 6_800,
        createdAt: iso(asked - 4_000 - n * 6_000),
        reasoning: null,
      });
    }
    const a = s.approval;
    into.approvals.push({
      id: `apr_dept_${s.key}`,
      runId,
      threadId,
      botId,
      requestId: `rq_dept_${s.key}`,
      kind: a.kind,
      intention: a.intention,
      target: a.target,
      detail: a.detail,
      detailJson: JSON.stringify({ kind: a.kind, server: a.server, target: a.target, readOnly: false, canRememberForSession: false }),
      state: 'pending',
      initiator: 'person',
      decidedBy: null,
      rememberRule: null,
      decidedAt: null,
      createdAt: iso(answered - 2_000),
    });
  }
}
