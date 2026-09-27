import { describe, expect, it } from 'vitest';
import { openStore, type Store } from '@harness/store';
import { describeGrantedWork, grantedToolNames } from './threadWork.js';

/*
 * What a distilled routine remembers about the run it came from.
 *
 * The old version read `step.summary`, which is `${server}/${tool}`, so every
 * routine said "the work was: browser/browser_navigate, browser/browser_find"
 * and a person reading it could not tell whether it had captured the right
 * thing. These tests pin the nouns being kept -- and, just as importantly, pin
 * the three kinds of value that must NOT be kept, because each of them would
 * produce an instruction that looks precise and is not.
 */

function seed(): { store: Store; threadId: string; call: (server: string, tool: string, args: unknown, ok?: boolean) => void } {
  const store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bot = store.bots.create({
    name: 'Scout',
    role: 'looks things up',
    systemPrompt: '',
    approvalPolicy: 'ask_on_write',
  });
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 't' });
  const message = store.messages.create({
    threadId: thread.id,
    authorKind: 'bot',
    authorId: bot.id,
    bodyMd: '',
    parentId: null,
    triggerDepth: 0,
  });
  const run = store.runs.create({
    messageId: message.id,
    threadId: thread.id,
    botId: bot.id,
    prompt: 'go',
    routineId: null,
    initiator: 'person',
  });

  const call = (server: string, tool: string, args: unknown, ok = true): void => {
    const step = store.steps.create({
      runId: run.id,
      kind: 'tool',
      summary: `${server}/${tool}`,
    });
    const row = store.toolCalls.create({
      stepId: step.id,
      runId: run.id,
      server,
      tool,
      args,
      isReadOnly: false,
    });
    store.toolCalls.complete(row.id, { ok, result: ok ? 'fine' : null });
  };

  return { store, threadId: thread.id, call };
}

describe('describeGrantedWork', () => {
  it('keeps the nouns a later run needs, not just the tool name', () => {
    const { store, threadId, call } = seed();
    call('browser', 'browser_navigate', { url: 'https://github.com/acme/api/actions' });
    call('harness', 'shell', { command: 'npm test -- --run' });

    const work = describeGrantedWork(store, threadId);
    expect(work).toEqual([
      'browser/browser_navigate — https://github.com/acme/api/actions',
      'harness/shell — npm test -- --run',
    ]);
  });

  it('drops a page ref, which identifies nothing later', () => {
    /*
     * The reason this matters more than tidiness: `ref` is an index into the
     * numbered list `browser_find` returned, invalidated by navigation, and the
     * label it stood for is never persisted. A routine carrying `{"ref": 3}`
     * would look precise and click whatever happens to be third.
     */
    const { store, threadId, call } = seed();
    call('browser', 'browser_click', { ref: 3 });

    const work = describeGrantedWork(store, threadId);
    expect(work).toEqual(['browser/browser_click']);
    expect(work.join()).not.toContain('3');
  });

  it('keeps the useful half of a call that also carries a ref', () => {
    const { store, threadId, call } = seed();
    call('browser', 'browser_type', { ref: 7, text: 'failed job' });

    expect(describeGrantedWork(store, threadId)).toEqual([
      'browser/browser_type — failed job',
    ]);
  });

  it('never prints the redaction marker back as though it were a value', () => {
    /*
     * `redactValue` writes this exact string for a vault secret or any key
     * matching /pass|secret|token|key|auth/. Echoing it would put the word
     * "[redacted]" into an instruction as a value to use.
     */
    const { store, threadId, call } = seed();
    call('api', 'login', { user: 'ana', apiKey: '[redacted]' });

    const work = describeGrantedWork(store, threadId);
    expect(work).toEqual(['api/login — ana']);
    expect(work.join()).not.toContain('redacted');
  });

  it('does not let one chatty tool become forty lines in every prompt', () => {
    /*
     * `skill-hint.ts` already makes this argument for counting unique steps: "a
     * loop that read forty files is one thing learned, not forty". Collapsing to
     * a tool name used to give it for free; keeping arguments means saying it.
     */
    const { store, threadId, call } = seed();
    for (let i = 0; i < 40; i += 1) call('fs', 'read', { path: `src/file-${i}.ts` });

    const work = describeGrantedWork(store, threadId);
    expect(work).toHaveLength(1);
    expect(work[0]).toContain('src/file-0.ts');
    expect(work[0]).toContain('(and 37 more)');
  });

  it('describes only calls that succeeded', () => {
    /* The same rule `grantedToolNames` follows. A refused call is not something
       the thread proved, and listing it as "the work" describes a run that did
       not happen. */
    const { store, threadId, call } = seed();
    call('browser', 'browser_navigate', { url: 'https://ok.example' });
    call('shell', 'rm', { command: 'rm -rf /' }, false);

    const work = describeGrantedWork(store, threadId);
    expect(work).toHaveLength(1);
    expect(work.join()).not.toContain('rm -rf');
  });

  it('groups by tool in order of first use', () => {
    const { store, threadId, call } = seed();
    call('b', 'two', { url: 'second' });
    call('a', 'one', { url: 'first' });
    call('b', 'two', { url: 'again' });

    expect(describeGrantedWork(store, threadId).map((l) => l.split(' —')[0])).toEqual([
      'b/two',
      'a/one',
    ]);
  });

  it('clips a very long value rather than carrying a whole page into a prompt', () => {
    const { store, threadId, call } = seed();
    call('http', 'get', { body: 'x'.repeat(5_000) });

    const work = describeGrantedWork(store, threadId);
    expect(work[0]?.length).toBeLessThan(300);
    expect(work[0]).toContain('…');
  });

  it('stops the list and says so rather than truncating a line mid-value', () => {
    /* A line cut mid-URL reads as an address to open and is not one. */
    const { store, threadId, call } = seed();
    for (let i = 0; i < 60; i += 1) {
      call('t', `tool${i}`, { url: `https://example.com/${'p'.repeat(100)}/${i}` });
    }

    const work = describeGrantedWork(store, threadId);
    const last = work[work.length - 1] ?? '';
    expect(last).toMatch(/^…and \d+ more tool\(s\), not listed here$/);
    expect(work.join('\n').length).toBeLessThan(2_200);
  });
});

describe('grantedToolNames', () => {
  it('still only carries forward what succeeded', () => {
    const { store, threadId, call } = seed();
    call('browser', 'browser_read', {});
    call('shell', 'run', { command: 'x' }, false);

    expect(grantedToolNames(store, threadId)).toEqual(['browser/browser_read']);
  });
});
