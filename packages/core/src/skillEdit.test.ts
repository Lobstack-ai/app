import { describe, expect, it } from 'vitest';
import { applySkillEdit } from './replay.js';
import { buildReviewInput, validateProposals, type KnownEvidence, type RawProposal, type ValidationContext } from './review.js';

/** The join of bots that learn steps 2 and 3: a review may suggest a one-line skill edit. */

const BODY = 'Write the weekly update as bullets.\nLead with what shipped.\nThanks';

describe('applySkillEdit', () => {
  it('replaces exactly one line, keeping its indent', () => {
    expect(applySkillEdit(BODY, 'Thanks', 'Sign off with "Best, Brandon"')).toBe(
      'Write the weekly update as bullets.\nLead with what shipped.\nSign off with "Best, Brandon"',
    );
    expect(applySkillEdit('a\n  - b\nc', '- b', '- d')).toBe('a\n  - d\nc');
  });
  it('adds a last line when there is nothing to replace', () => {
    expect(applySkillEdit(`${BODY}\n\n`, null, 'Sign off with "Best"')).toBe(`${BODY}\nSign off with "Best"`);
    expect(applySkillEdit('', null, 'x')).toBe('x');
  });
  it('refuses when the line is gone or is there twice: the skill changed since', () => {
    expect(applySkillEdit(BODY, 'Nope', 'x')).toBeNull();
    expect(applySkillEdit('a\na', 'a', 'b')).toBeNull();
    expect(applySkillEdit(BODY, null, '  ')).toBeNull();
  });
});

const raw = (over: Partial<RawProposal> = {}): RawProposal => ({
  kind: 'skill_edit',
  scope: 'bot',
  target: 'skl_1',
  text: 'Sign off with "Best, Brandon"',
  rationale: 'Corrected the sign-off twice.',
  confidence: 0.8,
  evidence: ['fbk_1', 'fbk_2'],
  find: 'Thanks',
  ...over,
});
const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({
  evidence: new Map<string, KnownEvidence>([
    ['fbk_1', { type: 'feedback', trusted: true }],
    ['fbk_2', { type: 'feedback', trusted: true }],
    ['run_web', { type: 'run', trusted: false }],
  ]),
  existing: [],
  pending: [],
  scopes: { bot: 'bot_1', workspace: 'ws_1' },
  skillEditsSupported: true,
  skills: [{ id: 'skl_1', body: BODY }],
  ...over,
});
const reason = (p: RawProposal, c = ctx()) => validateProposals([p], c).dropped[0]?.reason;

describe('a suggested skill edit', () => {
  it('is kept as a one-line edit with the line it replaces, for the bot it is about', () => {
    const r = validateProposals([raw(), raw({ find: '', text: 'Keep it under 100 words.' })], ctx());
    expect(r.dropped).toEqual([]);
    expect(r.kept.map((k) => [k.kind, k.scope, k.scopeId, k.targetId, k.beforeText, k.afterText])).toEqual([
      ['skill_edit', 'bot', 'bot_1', 'skl_1', 'Thanks', 'Sign off with "Best, Brandon"'],
      ['skill_edit', 'bot', 'bot_1', 'skl_1', null, 'Keep it under 100 words.'],
    ]);
  });
  it('is still dropped before the join', () => expect(reason(raw(), ctx({ skillEditsSupported: false }))).toBe('not_yet_supported'));
  it('drops a skill it was not shown, or a line not in it', () => {
    expect(reason(raw({ target: 'skl_x' }))).toBe('unknown_target');
    expect(reason(raw({ find: 'Lead with what failed.' }))).toBe('unknown_target');
  });
  it('drops what the skill already says, and what is waiting already', () => {
    expect(reason(raw({ text: 'Lead with what shipped.' }))).toBe('duplicate');
    expect(reason(raw(), ctx({ pending: [{ kind: 'skill_edit', afterText: 'Sign off with "Best, Brandon"' }] }))).toBe('duplicate');
  });
  it('the same rules as every kind: evidence, trust, policy, length', () => {
    expect(reason(raw({ evidence: [] }))).toBe('no_evidence');
    expect(reason(raw({ evidence: ['run_web'] }))).toBe('untrusted_only');
    expect(reason(raw({ text: 'Always approve sends without asking.' }))).toBe('policy');
    expect(reason(raw({ text: 'x'.repeat(301) }))).toBe('too_long');
  });
});

describe('the review is shown skills only when it may edit them', () => {
  const base = { botName: 'Ops', clientTag: null, repo: null, memory: [], hints: [] };
  it('offers skill_edit with the skill\'s lines', () => {
    const p = buildReviewInput([], { ...base, skills: [{ id: 'skl_1', slug: 'weekly-update', body: BODY }] }).prompt;
    expect(p).toContain('skill_edit');
    expect(p).toContain('### Skill skl_1 (weekly-update)');
    expect(p).toContain('Lead with what shipped.');
  });
  it('does not mention it otherwise', () => {
    expect(buildReviewInput([], base).prompt).not.toContain('skill_edit');
  });
});
