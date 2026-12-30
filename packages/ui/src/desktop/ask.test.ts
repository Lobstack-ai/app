import { describe, expect, it } from 'vitest';
import type { Bot } from '@harness/core';
import { agentFor } from './ask.js';

const bot = (id: string, name: string, role: string, systemPrompt = ''): Bot => ({ id, name, role, systemPrompt }) as unknown as Bot;
const bots = [bot('w', 'Repo Watcher', 'Reviews pull requests'), bot('i', 'Inbox Triage', 'Sorts the support inbox'), bot('l', 'Ledger', 'Bookkeeping'), bot('r', 'Scout', 'Research')];

describe('who a job is for', () => {
  it.each([
    ['pay the figma invoice', 'l'],
    ['What’s due this week?', 'l'],
    ['reply to the last email from Priya', 'i'],
    ['why did the deploy fail', 'w'],
    ['compare three caterers', 'r'],
    ['good morning', 'w'],
  ])('%s', (words, id) => expect(agentFor(words, bots)?.id).toBe(id));
  it('is nobody when there are no agents', () => expect(agentFor('hello', [])).toBeUndefined());
});
