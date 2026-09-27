import { describe, expect, it } from 'vitest';
import {
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_MESSAGE_CHARS,
  applyApprovalPolicy,
  composeConversationContext,
  ruleFor,
  type ContextMessage,
} from './prompt.js';
import { DEFAULT_MEMORY_BUDGET_CHARS, composeSystemPrompt, fitMemory, isPinnedNote } from './prompt.js';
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
    expect(out).toContain('Ben (bot): I will fix the ledger');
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
