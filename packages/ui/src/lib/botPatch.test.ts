import { describe, expect, it } from 'vitest';
import type { Bot } from '@harness/core';
import { UNEDITABLE_BOT_FIELDS, botPatch } from './botPatch.js';

/** A complete bot. Typed as `Bot`, so a new domain field must be added here. */
const BOT: Bot = {
  id: 'bot_a',
  workspaceId: 'ws',
  name: 'Ada',
  role: 'reads the inbox',
  systemPrompt: 'You read the inbox.',
  profileMd: '- prefers metric units',
  modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
  connectorIds: ['con_github'],
  skillIds: ['skill_close'],
  approvalPolicy: 'ask_on_write',
  budgetUsd: 20,
  repoId: null,
  billTo: null,
  thinkingDefault: 'deep',
  routing: { preset: 'cheapest', constraints: { maxCallUsd: 0.05 } },
  runtime: 'acp:claude-code',
  avatar: null,
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('the patch the profile editor sends', () => {
  /*
   * The regression that produced this file: `skillIds` was missing from the
   * hand-written list, so ticking a skill did nothing and said nothing.
   *
   * Derived from the bot rather than from a second hand-written list, so
   * adding a field to `Bot` and forgetting to save it fails here instead of
   * being discovered by a user whose setting will not stick.
   */
  it('carries every field that is not identity or bookkeeping', () => {
    const skipped = new Set<string>(UNEDITABLE_BOT_FIELDS);
    const editable = Object.keys(BOT).filter((k) => !skipped.has(k));
    expect(Object.keys(botPatch(BOT)).sort()).toEqual(editable.sort());
  });

  it('carries the values, not just the keys', () => {
    expect(botPatch(BOT)).toMatchObject({
      name: 'Ada',
      skillIds: ['skill_close'],
      connectorIds: ['con_github'],
      profileMd: '- prefers metric units',
      budgetUsd: 20,
    });
  });

  it('never sends identity or the archive flag', () => {
    const patch = botPatch(BOT) as Record<string, unknown>;
    for (const field of UNEDITABLE_BOT_FIELDS) {
      expect(field in patch, field).toBe(false);
    }
  });
});
