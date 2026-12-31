import { describe, expect, it } from 'vitest';
import {
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_MESSAGE_CHARS,
  applyApprovalPolicy,
  composeConversationContext,
  withBackground,
  isActingBrowserCall,
  ruleFor,
  type ContextMessage,
} from './prompt.js';
import {
  DEFAULT_MEMORY_BUDGET_CHARS,
  DEFAULT_SKILL_BUDGET_CHARS,
  composeSystemPrompt,
  fitMemory,
  fitSkills,
  isPinnedNote,
  type FittedSkill,
} from './prompt.js';
import type { PermissionAsk } from './runtime.js';

/**
 * The transcript a bot in a channel is shown.
 *
 * The one thing it must get right is that a bot can tell its own words from
 * everyone else's: a model that reads its own previous reply as somebody
 * else's contribution answers it, then answers that, and the thread fills with
 * one participant agreeing with itself.
 */

const msg = (over: Partial<ContextMessage>): ContextMessage => ({
  authorKind: 'bot',
  authorName: 'Ana',
  isSelf: false,
  bodyMd: 'something',
  ...over,
});

describe('composeConversationContext', () => {
  it('says nothing when there is nothing to say', () => {
    expect(composeConversationContext([])).toBe('');
    // An empty body is the run's own placeholder message, mid-stream.
    expect(composeConversationContext([msg({ bodyMd: '   ' })])).toBe('');
  });

  it('marks the reader as "(you)" and nobody else', () => {
    const out = composeConversationContext([
      msg({ authorKind: 'human', authorName: null, bodyMd: 'are the totals right?' }),
      msg({ authorName: 'Ana', isSelf: true, bodyMd: 'four cents out' }),
      msg({ authorName: 'Ben', isSelf: false, bodyMd: 'I will fix the ledger' }),
      msg({ authorKind: 'system', authorName: null, bodyMd: 'Ana needs an answer' }),
    ]);

    expect(out).toContain('Ana (you): four cents out');
    expect(out).toContain('Ben (agent): I will fix the ledger');
    expect(out).toContain('Person: are the totals right?');
    expect(out).toContain('Workspace: Ana needs an answer');

    // "You:" is the single most likely line for a bot to mistake for its own,
    // so the human is never labelled that way.
    expect(out).not.toMatch(/^You:/m);
    // One labelled line, not counting the preamble that explains the label.
    expect(out.match(/^\S+ \(you\):/gm)).toHaveLength(1);
  });

  it('keeps the newest messages when there are too many', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      msg({ authorName: 'Ana', bodyMd: `line ${i}` }),
    );
    const out = composeConversationContext(many, { limit: 5 });

    expect(out).toContain('line 39');
    expect(out).toContain('line 35');
    expect(out).not.toContain('line 34');
    expect(out).toMatch(/35 earlier messages are not shown/);
  });

  it('spends the character budget on the newest messages, not the oldest', () => {
    const wall = Array.from({ length: 10 }, (_, i) =>
      msg({ authorName: 'Ana', bodyMd: `${i} ${'x'.repeat(400)}` }),
    );
    const out = composeConversationContext(wall, { maxChars: 1_000 });

    expect(out.length).toBeLessThan(2_000);
    expect(out).toContain('9 xxx');
    expect(out).not.toContain('0 xxx');
  });

  it('truncates one enormous message rather than letting it evict the room', () => {
    const out = composeConversationContext([
      msg({ authorName: 'Ana', bodyMd: 'y'.repeat(MAX_CONTEXT_MESSAGE_CHARS * 3) }),
      msg({ authorName: 'Ben', bodyMd: 'and here is my point' }),
    ]);

    expect(out).toContain('[truncated]');
    // The other voice survived, which is the entire reason for the cap.
    expect(out).toContain('and here is my point');
    expect(out.length).toBeLessThan(MAX_CONTEXT_CHARS);
  });
});

/*
 * SHELL IS THE ONE APPROVAL A PER-BOT SETTING CANNOT WAIVE.
 *
 * `auto` is checked before the unattended rule, deliberately — a user who turns
 * approvals off meant it, and a scheduled run still honours that. Shell is the
 * exception, and these pin it: the blast radius is whatever the model decides
 * to type, on this machine, at 6am, with nobody reading it, and a bot put on
 * `auto` before this tool existed was given authority over a smaller product.
 */
describe('applyApprovalPolicy — shell', () => {
  const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
    requestId: 'apr_1',
    kind: 'shell',
    intention: 'Run npm test',
    target: 'npm test',
    detail: 'npm test',
    readOnly: false,
    canRememberForSession: true,
    server: null,
    args: null,
    ...over,
  });

  it('refuses a command in an unattended run, even on auto', () => {
    const out = applyApprovalPolicy('auto', ask(), new Set(), { unattended: true });
    expect(out.action).toBe('auto_deny');
  });

  it('still lets a routine use every other tool on auto', () => {
    const out = applyApprovalPolicy('auto', ask({ kind: 'mcp', target: 'create_issue' }), new Set(), {
      unattended: true,
    });
    expect(out.action).toBe('auto_approve');
  });

  it('runs a command on auto when a person is there', () => {
    const out = applyApprovalPolicy('auto', ask(), new Set(), { unattended: false });
    expect(out.action).toBe('auto_approve');
  });

  it('asks on the default policy', () => {
    expect(applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false }).action).toBe(
      'ask',
    );
  });

  /*
   * The reason `targetFor` exists. One "always allow" has to mean the command
   * on the card, not the tool that ran it — otherwise approving `npm test`
   * once authorises `rm -rf /` for the rest of the session.
   */
  it('scopes "always allow" to the exact command', () => {
    const remembered = new Set([ruleFor(ask({ target: 'npm test' }))]);
    expect(
      applyApprovalPolicy('ask_on_write', ask({ target: 'npm test' }), remembered, {
        unattended: false,
      }).action,
    ).toBe('auto_approve');
    expect(
      applyApprovalPolicy('ask_on_write', ask({ target: 'rm -rf /' }), remembered, {
        unattended: false,
      }).action,
    ).toBe('ask');
  });
});

/*
 * A FILE CHANGE IS A WRITE, AND STAYS ONE AT 6AM.
 *
 * `edit_file` and `write_file` ask as `write`. With nobody watching that is
 * denied like any other non-read-only call -- a rule granted earlier does not
 * change it -- and only a bot a person put on "Never ask" goes ahead, exactly
 * as before those tools existed. Nothing about them widened the policy.
 */
describe('applyApprovalPolicy — a file change', () => {
  const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
    requestId: 'apr_w',
    kind: 'write',
    intention: 'Add the summary',
    target: 'README.md',
    detail: '--- a/README.md\n+++ b/README.md\n',
    readOnly: false,
    canRememberForSession: true,
    server: null,
    args: null,
    ...over,
  });

  it('is refused in an unattended run on both asking policies, remembered or not', () => {
    const remembered = new Set([ruleFor(ask())]);
    for (const policy of ['ask_on_write', 'ask_always'] as const) {
      expect(applyApprovalPolicy(policy, ask(), remembered, { unattended: true }).action).toBe('auto_deny');
    }
  });

  it('goes ahead unattended only on "Never ask"', () => {
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: true }).action).toBe('auto_approve');
  });

  it('asks a person who is there, and "always allow" covers that one file', () => {
    const remembered = new Set([ruleFor(ask())]);
    expect(applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false }).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', ask(), remembered, { unattended: false }).action).toBe(
      'auto_approve',
    );
    expect(
      applyApprovalPolicy('ask_on_write', ask({ target: 'src/app.ts' }), remembered, { unattended: false }).action,
    ).toBe('ask');
  });
});

/*
 * THE ARTIFACT CARVE-OUT, AND THE LINE IT MUST NOT CROSS.
 *
 * A routine that runs at 6am, builds a report and posts it is the main thing
 * artifacts are for. The blanket unattended deny would kill exactly that, in
 * exactly the case where nobody is there to press Approve -- so `artifact` is
 * auto-approved unattended.
 *
 * It is defensible only because the bytes can only come from inside the bot's
 * own working directory, and the bot is already posting messages into that
 * thread unattended. Putting a file beside a message it can already write is
 * the same reach as the message.
 *
 * The `shell` deny sits ABOVE it and must stay there. Both are asserted in the
 * same block so an edit that inverts the order fails here rather than at 6am
 * on somebody's machine.
 */
describe('applyApprovalPolicy — artifacts unattended', () => {
  const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
    requestId: 'apr_2',
    kind: 'artifact',
    intention: 'Post report.pdf',
    target: 'post_file report.pdf from ./out/report.pdf',
    detail: 'report.pdf',
    readOnly: false,
    canRememberForSession: true,
    server: null,
    args: null,
    ...over,
  });

  it('lets a 6am routine post the file it just made, with nobody watching', () => {
    const out = applyApprovalPolicy('ask_always', ask(), new Set(), { unattended: true });
    expect(out.action).toBe('auto_approve');
  });

  it('STILL refuses a command in the same run', () => {
    /* The ordering assertion. If the carve-out is ever moved above the shell
       deny, or widened to match on something coarser than `kind`, this fails. */
    const out = applyApprovalPolicy('ask_always', ask({ kind: 'shell', target: 'rm -rf /' }), new Set(), {
      unattended: true,
    });
    expect(out.action).toBe('auto_deny');
  });

  it('still asks a person when there is a person', () => {
    /* Unattended is the exception, not the rule. With somebody watching, a
       file going into their thread is still their decision. */
    const out = applyApprovalPolicy('ask_always', ask(), new Set(), { unattended: false });
    expect(out.action).toBe('ask');
  });
});

/*
 * EVERY BOT HAS A BROWSER NOW, SO A 6AM ROUTINE MUST NOT DRIVE ONE.
 *
 * Reading is free: search, fetch, navigate and read are read-only and are
 * approved whatever else is true. Acting on a page -- click, type, select, a
 * new tab -- asks a person, and with nobody there it is refused, even on
 * `auto`, the same way shell is.
 */
describe('applyApprovalPolicy — the built-in browser', () => {
  const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
    requestId: 'apr_3',
    kind: 'mcp',
    intention: 'Click Submit',
    target: 'browser_click',
    detail: '{"ref":3}',
    readOnly: false,
    canRememberForSession: true,
    server: 'browser',
    args: { ref: 3 },
    ...over,
  });

  it('lets a routine search and read the web, with nobody watching', () => {
    for (const target of ['web_search', 'web_fetch', 'browser_navigate', 'browser_read']) {
      const out = applyApprovalPolicy('ask_on_write', ask({ target, readOnly: true }), new Set(), { unattended: true });
      expect(out.action, target).toBe('auto_approve');
    }
  });

  it('refuses clicking, typing and the rest in an unattended run, even on auto', () => {
    for (const target of ['browser_click', 'browser_type', 'browser_select', 'browser_new_tab', 'browser.browser_type']) {
      const out = applyApprovalPolicy('auto', ask({ target }), new Set(), { unattended: true });
      expect(out.action, target).toBe('auto_deny');
    }
  });

  it('refuses them even when a remembered rule would have allowed it', () => {
    const remembered = new Set([ruleFor(ask())]);
    expect(applyApprovalPolicy('ask_on_write', ask(), remembered, { unattended: true }).action).toBe('auto_deny');
  });

  it('still asks a person who is there, and auto still means auto for them', () => {
    expect(applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false }).action).toBe('ask');
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: false }).action).toBe('auto_approve');
  });

  it('treats a browser tool it does not know as acting, until it says it is read-only', () => {
    expect(isActingBrowserCall(ask({ target: 'browser_future_thing', readOnly: false }))).toBe(true);
    expect(isActingBrowserCall(ask({ target: 'browser_future_thing', readOnly: true }))).toBe(false);
    // Another server's click is that server's business.
    expect(isActingBrowserCall(ask({ server: 'github', target: 'browser_click' }))).toBe(false);
  });

  it('tells every bot it can search and read the web, and to cite what it read', () => {
    const prompt = composeSystemPrompt({
      bot: { name: 'Ada', role: '', systemPrompt: '', profileMd: '' },
      workspace: { name: 'Acme', knowledgeMd: '' },
      teammates: [],
    });
    expect(prompt).toMatch(/web_search/);
    expect(prompt).toMatch(/web_fetch/);
    expect(prompt).toMatch(/Cite every page you used/);
    expect(prompt).toMatch(/Clicking, typing or submitting on a site/);
  });

  /*
   * 2026-10-04: a bot handed a Higgsfield link it could not show drew an SVG
   * unicorn by hand and called it the Higgsfield image. The daemon now brings
   * the real file in (server/mediaCapture.ts); this is the half that tells the
   * bot so, and forbids the substitute.
   */
  it('tells every bot that generated media is shown for it, and never to substitute or misattribute it', () => {
    const prompt = composeSystemPrompt({
      bot: { name: 'Hailey', role: 'Creative director', systemPrompt: '', profileMd: '' },
      workspace: { name: 'Acme', knowledgeMd: '' },
      teammates: [],
    });
    expect(prompt).toMatch(/connector generates are saved into the\s+conversation and shown in the canvas/);
    expect(prompt).toMatch(/Never redraw, trace or substitute generated media/);
    expect(prompt).toMatch(/hand-written SVG is not the image the tool made/);
    expect(prompt).toMatch(/never say a\s+tool made something it did not/);
    expect(prompt).toMatch(/failed, is still running, or\s+returned nothing, say exactly that/);
  });

  it('tells a bot with request_help to hand sign-ins, CAPTCHAs and payments to the person, and only then', () => {
    const base = {
      bot: { name: 'Ada', role: '', systemPrompt: '', profileMd: '' },
      workspace: { name: 'Acme', knowledgeMd: '' },
      teammates: [],
    };
    const prompt = composeSystemPrompt({ ...base, tools: ['request_help', 'ask_human'] });
    expect(prompt).toContain('## When your browser needs a person');
    expect(prompt).toMatch(/call request_help/);
    expect(prompt).toMatch(/Never try to solve, bypass or click through a CAPTCHA/);
    expect(prompt).toMatch(/Never type a password or payment details/);
    // A routine whose allowlist leaves it out is not told to call it.
    expect(composeSystemPrompt({ ...base, tools: ['ask_human'] })).not.toContain('request_help');
  });
});

/*
 * A connector that can move money (PayPal, Stripe, Coinbase). Its writes ask a
 * person every time -- on "Never ask" too, and past any "always allow" -- and
 * are refused with nobody there. Its reads stay free.
 */
describe('applyApprovalPolicy — connectors that move money', () => {
  const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
    requestId: 'apr_money',
    kind: 'mcp',
    intention: 'Refund order 1234',
    target: 'paypal.create_refund',
    detail: '{"amount":"250.00"}',
    readOnly: false,
    canRememberForSession: true,
    server: 'paypal',
    args: { amount: '250.00' },
    fingerprint: 'fp_1',
    ...over,
  });
  const money = { movesMoney: true };

  it('asks a person on a bot set to Never ask', () => {
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: false, ...money }).action).toBe('ask');
    // A call on a connector that cannot move money, and is not final, is auto, as before.
    expect(applyApprovalPolicy('auto', ask({ target: 'paypal.create_draft_invoice' }), new Set(), { unattended: false }).action).toBe('auto_approve');
    // A refund can't be undone, so it asks wherever it is (hardAsks.ts).
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: false })).toEqual({ action: 'ask', hard: 'irreversible' });
  });

  it('refuses it in a scheduled run, on every policy', () => {
    for (const policy of ['auto', 'ask_on_write', 'ask_always'] as const) {
      const out = applyApprovalPolicy(policy, ask(), new Set(), { unattended: true, ...money });
      expect(out.action, policy).toBe('auto_deny');
      if (out.action === 'auto_deny') expect(out.reason).toMatch(/never moves money/);
    }
  });

  it('asks every time: an "always allow" for this exact call is not read', () => {
    const remembered = new Set([ruleFor(ask())]);
    expect(applyApprovalPolicy('ask_on_write', ask(), remembered, { unattended: false, ...money }).action).toBe('ask');
    // Without the flag a remembered rule still works for a call that is not final.
    const draft = ask({ target: 'paypal.create_draft_invoice' });
    expect(applyApprovalPolicy('ask_on_write', draft, new Set([ruleFor(draft)]), { unattended: false }).action).toBe('auto_approve');
  });

  it('leaves reads free, attended or not', () => {
    const read = ask({ target: 'paypal.list_invoices', readOnly: true });
    expect(applyApprovalPolicy('ask_on_write', read, new Set(), { unattended: true, ...money }).action).toBe('auto_approve');
    expect(applyApprovalPolicy('auto', read, new Set(), { unattended: false, ...money }).action).toBe('auto_approve');
    // Ask-always still asks for a read, as it always has.
    expect(applyApprovalPolicy('ask_always', read, new Set(), { unattended: false, ...money }).action).toBe('ask');
  });
});

describe('applyApprovalPolicy — letting other people in', () => {
  const of = (tool: string, readOnly = false) =>
    applyApprovalPolicy('auto', { kind: 'mcp', server: 'google-drive', target: `google-drive/${tool}`, readOnly, args: {} } as PermissionAsk, new Set(), { unattended: false });
  it('always asks, whatever the agent is set to', () => {
    for (const t of ['share_file', 'create_shared_link', 'share_meeting_report', 'add_collaborator', 'create_permission']) expect(of(t), t).toEqual({ action: 'ask', hard: 'share' });
  });
  it('leaves reading who has access, shared drives and a shared screen alone', () => {
    for (const t of ['get_file_permissions', 'list_shared_drives', 'get_shared_drive_metadata']) expect(of(t, true).action, t).toBe('auto_approve');
    for (const t of ['screen_share_status', 'create_file']) expect(of(t).action, t).toBe('auto_approve');
  });
});

describe('applyApprovalPolicy — connectors that publish in public', () => {
  const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
    requestId: 'apr_post',
    kind: 'mcp',
    intention: 'Post the launch thread',
    target: 'typefully.create_draft',
    detail: '{"publish_at":"now"}',
    readOnly: false,
    canRememberForSession: true,
    server: 'typefully',
    args: { publish_at: 'now' },
    fingerprint: 'fp_post',
    ...over,
  });
  const publishes = { publishes: true };

  it('asks a person on an agent set to Never ask', () => {
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: false, ...publishes }).action).toBe('ask');
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: false }).action).toBe('auto_approve');
  });

  it('refuses it in a scheduled run, on every policy, and says a person publishes', () => {
    for (const policy of ['auto', 'ask_on_write', 'ask_always'] as const) {
      const out = applyApprovalPolicy(policy, ask(), new Set(), { unattended: true, ...publishes });
      expect(out.action, policy).toBe('auto_deny');
      if (out.action === 'auto_deny') expect(out.reason).toMatch(/never publishes/);
    }
  });

  it('ignores an "always allow", and cannot be bought by an earned permission', () => {
    const remembered = new Set([ruleFor(ask())]);
    expect(applyApprovalPolicy('ask_on_write', ask(), remembered, { unattended: false, ...publishes }).action).toBe('ask');
    const earned = { id: 'grant_1', attendedOnly: false };
    expect(applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: false, earned, ...publishes }).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', ask(), new Set(), { unattended: true, earned, ...publishes }).action).toBe('auto_deny');
  });

  it('leaves reading the queue and the stats free', () => {
    const read = ask({ target: 'typefully.list_drafts', readOnly: true });
    expect(applyApprovalPolicy('ask_on_write', read, new Set(), { unattended: true, ...publishes }).action).toBe('auto_approve');
  });
});

describe('memory budget', () => {
  const parts = (profileMd: string, knowledgeMd: string, memoryBudgetChars?: number) => ({
    bot: { name: 'Ada', role: '', systemPrompt: '', profileMd },
    workspace: { name: 'Acme', knowledgeMd, ...(memoryBudgetChars !== undefined ? { memoryBudgetChars } : {}) },
    teammates: [],
  });
  const notes = (prefix: string, n: number, width = 40) =>
    Array.from({ length: n }, (_, i) => `- ${prefix} ${String(i).padStart(3, '0')} ${'x'.repeat(width)}`).join('\n');

  it('passes memory under budget through unchanged', () => {
    const profile = '- prefers tabs\n- signs off as A';
    const knowledge = '## Deploys\nOnly on Tuesdays.';
    const fitted = fitMemory(profile, knowledge, DEFAULT_MEMORY_BUDGET_CHARS);
    expect(fitted.profileMd).toBe(profile);
    expect(fitted.knowledgeMd).toBe(knowledge);
    expect(fitted.omitted.notes).toBe(0);
    const prompt = composeSystemPrompt(parts(profile, knowledge));
    expect(prompt).toContain(profile);
    expect(prompt).toContain(knowledge);
    expect(prompt).not.toMatch(/Memory was trimmed/);
  });

  it('prunes deterministically: the same input always gives the same output', () => {
    const profile = notes('bot', 200);
    const knowledge = notes('ws', 200);
    const a = composeSystemPrompt(parts(profile, knowledge, 5_000));
    const b = composeSystemPrompt(parts(profile, knowledge, 5_000));
    expect(a).toBe(b);
    expect(fitMemory(profile, knowledge, 5_000)).toEqual(fitMemory(profile, knowledge, 5_000));
  });

  it('keeps the newest notes, stays within budget, and says what it left out', () => {
    const profile = notes('bot', 100);
    const fitted = fitMemory(profile, '', 1_000);
    expect(fitted.keptChars).toBeLessThanOrEqual(1_000);
    expect(fitted.profileMd).toContain('bot 099');
    expect(fitted.profileMd).not.toContain('bot 000');
    // Kept lines stay in their original order, oldest of the survivors first.
    const kept = fitted.profileMd.split('\n');
    expect([...kept].sort()).toEqual(kept);
    expect(fitted.omitted.notes + kept.length).toBe(100);

    const prompt = composeSystemPrompt(parts(profile, '', 1_000));
    expect(prompt).toMatch(new RegExp(`${fitted.omitted.notes} older notes \\(${fitted.omitted.chars} characters\\)`));
  });

  it('always keeps a pinned note, however old', () => {
    const profile = `- [pin] Never deploy on Fridays\n${notes('bot', 100)}`;
    const fitted = fitMemory(profile, '', 600);
    expect(fitted.profileMd).toContain('[pin] Never deploy on Fridays');
    expect(fitted.profileMd).not.toContain('bot 000');
    expect(isPinnedNote('- [PIN] x')).toBe(true);
    expect(isPinnedNote('- a note about [pin] markers')).toBe(false);
  });

  it('does not let a long bot log crowd out workspace knowledge', () => {
    const fitted = fitMemory(notes('bot', 500), notes('ws', 10), 2_000);
    // All ten workspace lines fit in their half; the bot log gets the rest.
    expect(fitted.omitted.fromKnowledge).toBe(0);
    expect(fitted.knowledgeMd.split('\n')).toHaveLength(10);
    expect(fitted.omitted.fromProfile).toBeGreaterThan(0);
  });

  it('gives a source the other one did not need', () => {
    const fitted = fitMemory(notes('bot', 100), '', 2_000);
    // With no workspace knowledge, the bot's notes may use the whole budget.
    expect(fitted.keptChars).toBeGreaterThan(1_500);
  });
});

/**
 * The skills budget.
 *
 * WHY THIS ARRIVED LATE, AND WITH M2.4. `fitMemory` has bounded `profileMd` and
 * `knowledgeMd` since they were written. Skills had no aggregate bound at all:
 * `MAX_SKILL_CHARS` is 64,000 per skill, checked at the door, so ten bound
 * skills was up to 640,000 characters in the system prompt of every turn with
 * nothing to stop it. It survived because skills were hard to get and impossible
 * to change; making them editable is what makes people accumulate them.
 */
describe('fitSkills', () => {
  const skill = (slug: string, bodyChars: number): FittedSkill => ({
    slug,
    title: slug,
    description: `when you need ${slug}`,
    body: 'x'.repeat(bodyChars),
  });

  it('passes everything through when it all fits', () => {
    const skills = [skill('a', 100), skill('b', 100)];
    expect(fitSkills(skills)).toEqual(skills);
  });

  it('bounds the total, not just each one', () => {
    /* The actual hole: each of these is legal on its own -- comfortably under
       MAX_SKILL_CHARS -- and together they are what this exists to stop. */
    const skills = Array.from({ length: 10 }, (_, i) => skill(`s${i}`, 60_000));
    const fitted = fitSkills(skills);
    const total = fitted.reduce((n, s) => n + s.body.length, 0);
    expect(total).toBeLessThan(DEFAULT_SKILL_BUDGET_CHARS);
  });

  it('keeps the description of a skill whose body did not fit', () => {
    /*
     * Dropping it outright is the obvious thing and the wrong one: the model
     * would improvise the work while a document saying how to do it sat bound to
     * the bot. Named, it can say "there is a procedure for this and I cannot
     * read it", which a person can act on.
     */
    const fitted = fitSkills([skill('first', 40_000), skill('second', 40_000)]);
    expect(fitted).toHaveLength(2);
    expect(fitted[0]?.body).toHaveLength(40_000);
    expect(fitted[1]?.description).toBe('when you need second');
    expect(fitted[1]?.body).toContain('too long to include in full');
  });

  it('never renders a dropped body as an empty one', () => {
    /* A heading with nothing under it reads as a procedure with no steps, which
       is worse than one that says it was cut. */
    const fitted = fitSkills([skill('a', 47_000), skill('b', 40_000)]);
    expect(fitted[1]?.body.trim()).not.toBe('');
  });

  it('counts the placeholder against the budget it exists to respect', () => {
    const budget = 400;
    const fitted = fitSkills([skill('a', 380), skill('b', 5_000)], budget);
    const cost = fitted.reduce(
      (n, s) => n + s.body.length + s.title.length + s.slug.length + s.description.length + 32,
      0,
    );
    expect(cost).toBeLessThanOrEqual(budget);
  });

  it('keeps the order the user chose rather than packing by size', () => {
    /*
     * Sorting small-first would fit more in, and would make the prompt's shape
     * depend on the contents of the skills -- so editing one body could reorder
     * two others and invalidate the prefix cache for all of them. The file
     * header's whole argument for section order is cache stability.
     */
    const fitted = fitSkills([skill('big', 30_000), skill('small', 10)]);
    expect(fitted.map((s) => s.slug)).toEqual(['big', 'small']);
  });

  it('drops a skill entirely only when not even its heading fits', () => {
    const fitted = fitSkills([skill('a', 100), skill('b', 100)], 150);
    expect(fitted).toHaveLength(1);
    expect(fitted[0]?.slug).toBe('a');
  });

  it('is applied by composeSystemPrompt, not just available to it', () => {
    /* The budget is worth nothing if the one caller that matters skips it. */
    const prompt = composeSystemPrompt({
      bot: { name: 'Iris', role: '', systemPrompt: '', profileMd: '' },
      workspace: { name: 'Test', knowledgeMd: '' },
      teammates: [],
      skills: Array.from({ length: 10 }, (_, i) => skill(`s${i}`, 60_000)),
    });
    expect(prompt.length).toBeLessThan(DEFAULT_SKILL_BUDGET_CHARS + 20_000);
    expect(prompt).toContain('too long to include in full');
  });
});

describe('documents', () => {
  /* "No one will use it for work if it can't produce a proper document." The
     tool exists; this is the instruction that makes a model reach for it. */
  it('tells every bot to deliver documents as documents, and how to write one', () => {
    const prompt = composeSystemPrompt({
      bot: { name: 'Ada', role: '', systemPrompt: '', profileMd: '' },
      workspace: { name: 'W', knowledgeMd: '' },
      teammates: [],
    } as unknown as Parameters<typeof composeSystemPrompt>[0]);
    expect(prompt).toContain('post_document');
    expect(prompt).toMatch(/conclusion first/);
    expect(prompt).toMatch(/tables for/);
  });
});

describe('a channel is a team (agent channels, step 2)', () => {
  const parts = (inChannel: boolean, tools?: string[]) => ({
    bot: { name: 'Ledger', role: 'keeps the books', systemPrompt: '', profileMd: '' },
    workspace: { name: 'Acme', knowledgeMd: '' },
    teammates: [{ name: 'Pipeline', role: 'finds leads' }],
    inChannel,
    ...(tools ? { tools } : {}),
  });

  it('tells a channel member to split a request that spans jobs and answer once', () => {
    const prompt = composeSystemPrompt(parts(true, ['split_work', 'ask_teammate']));
    expect(prompt).toMatch(/split it with split_work and then\s+write ONE combined answer/);
    expect(prompt).toMatch(/folded under your\s+answer/);
  });

  it('says nothing of it in a DM, or without split_work', () => {
    expect(composeSystemPrompt(parts(false, ['split_work']))).not.toMatch(/ONE combined answer/);
    expect(composeSystemPrompt(parts(true, ['ask_teammate']))).not.toMatch(/ONE combined answer/);
  });
});

describe('the message to answer', () => {
  const asked = (bodyMd: string) => ({ authorKind: 'human' as const, authorName: null, isSelf: false, bodyMd });
  it('comes last, after an older request nobody answered', () => {
    const text = withBackground('Tell me about https://lobstack.ai', composeConversationContext([asked('Walk me through lobstack-x')]));
    expect(text.indexOf('Walk me through')).toBeLessThan(text.indexOf('Tell me about'));
    expect(text.endsWith('answer this one\n\nTell me about https://lobstack.ai')).toBe(true);
    expect(text).toContain('do not take up an earlier request again');
  });
  it('is the message and nothing else when nothing came before it', () => {
    expect(withBackground('Hello', '', composeConversationContext([]))).toBe('Hello');
  });
  it('every agent is told to answer it, to open a link it names, and to say what it could not do', () => {
    const p = composeSystemPrompt({ bot: { name: 'A', role: '', systemPrompt: '', profileMd: '' }, workspace: { name: 'W', knowledgeMd: '' }, teammates: [] });
    expect(p).toMatch(/newest message asks, and only that/);
    expect(p).toMatch(/names a website or a link, open that page first/);
    expect(p).toMatch(/first sentence says what you could not do/);
  });
});
