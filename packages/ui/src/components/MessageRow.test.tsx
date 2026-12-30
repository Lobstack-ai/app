import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Attachment, Bot, Message, Run, Thread } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { MessageRow, noticeText } from './MessageRow.js';

/**
 * Bot-to-bot, where a person can see it.
 *
 * TWO THINGS THAT WERE HAPPENING AND WERE NOT VISIBLE
 *
 * A bot asking a colleague wrote "**@Ben** could you check this" into the
 * thread and nothing else. It reads correctly and it is still only prose: a
 * skim could not tell it from Ana mentioning Ben in a sentence, while a
 * handoff -- the rarer, quieter path -- had carried a "via Ana" chip from the
 * beginning.
 *
 * And a refused dispatch wrote `**Ben was not called in**\n\n<reason>` into a
 * `system` message, which this component prints as TEXT. So the one surface
 * built to stop a brake being silent was showing its own asterisks, with the
 * paragraph break collapsed to a space. The reason itself -- one of six, a
 * union the daemon has always known -- reached the client on an event nothing
 * listened to and was then dropped.
 */

function bot(id: string, name: string): Bot {
  return {
    id,
    workspaceId: 'ws',
    name,
    role: '',
    systemPrompt: '',
    profileMd: '',
    modelPolicy: { primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' },
    connectorIds: [],
    skillIds: [],
    approvalPolicy: 'ask_on_write',
    budgetUsd: 20,
    repoId: null,
    billTo: null,
    avatar: null,
    archived: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function message(patch: Partial<Message>): Message {
  return {
    id: 'msg_1',
    threadId: 'th_1',
    authorKind: 'bot',
    authorId: 'bot_ana',
    bodyMd: 'hello',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: new Date().toISOString(),
    ...patch,
  };
}

const THREAD: Thread = {
  id: 'th_1',
  channelId: 'ch_1',
  title: 'A thread',
  runtimeSessionId: null,
  botId: 'bot_ana',
  status: 'open',
  createdAt: new Date().toISOString(),
  lastActiveAt: new Date().toISOString(),
  skillHintDismissedAt: null,
};

function render(m: Message, attachments: Attachment[] = [], runs: Run[] = []): string {
  const store = new Store();
  const actions = new Actions(store, new FixtureTransport());
  store.set({
    ready: true,
    status: 'open',
    bots: [bot('bot_ana', 'Ana'), bot('bot_ben', 'Ben')],
    view: { kind: 'thread', threadId: THREAD.id },
  });
  store.openThreadView({
    thread: THREAD,
    messages: [m],
    runs,
    steps: [],
    toolCalls: [],
    approvals: [],
    artifacts: [],
    attachments,
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport: new FixtureTransport() }}>
      <MessageRow id={m.id} />
    </RuntimeProvider>,
  );
}

describe('one bot addressing another', () => {
  it('says so beside the author, not only inside the sentence', () => {
    const html = render(message({ bodyMd: '**@Ben** could you check this', askedBotId: 'bot_ben' }));
    expect(html).toMatch(/asked Ben/);
  });

  /* An ordinary message must not grow a chip. The body is not consulted: a bot
     writing "@Ben" in prose addressed nobody, and that is the whole point of
     recording the ask as a field. */
  it('is silent when no colleague was addressed', () => {
    expect(render(message({ bodyMd: 'I will ask @Ben later' }))).not.toMatch(/asked Ben/);
  });

  it('keeps naming a handoff separately, because it is a different thing', () => {
    const html = render(message({ handoffFromBotId: 'bot_ana' }));
    expect(html).toMatch(/via Ana/);
  });
});

describe('a dispatch the workspace refused', () => {
  const refused = message({
    id: 'msg_notice',
    authorKind: 'system',
    authorId: 'system',
    bodyMd: 'The bots in this conversation have taken 6 turns between themselves in the last minute.',
    refusal: { reason: 'cooldown', botId: 'bot_ben' },
  });

  it('names the bot that did not run, and what kind of stop it was', () => {
    const html = render(refused);
    expect(html).toMatch(/Ben was not called in/);
    // In the workspace's words. Nobody watching a thread knows what `cooldown`
    // means; everybody knows what "too fast" means.
    expect(html).toMatch(/too fast/);
    expect(html).not.toMatch(/cooldown/);
  });

  it('shows the reason as a sentence, with no markup left in it', () => {
    const html = render(refused);
    expect(html).toMatch(/taken 6 turns/);
    // The asterisks that used to reach the screen.
    expect(html).not.toMatch(/\*\*/);
  });

  it('is told apart from any other system line', () => {
    expect(render(refused)).toMatch(/msg--refused/);
    const plain = render(
      message({ authorKind: 'system', authorId: 'system', bodyMd: 'Run cancelled.' }),
    );
    expect(plain).toMatch(/msg--system/);
    expect(plain).not.toMatch(/msg--refused/);
  });

  /* An older notice, written before the reason was a column, has no refusal on
     it. It must still render as the system line it was rather than as a
     half-filled refusal row naming nobody. */
  it('leaves a notice from before this change as a plain system line', () => {
    const old = message({
      authorKind: 'system',
      authorId: 'system',
      bodyMd: '**Ben was not called in**',
    });
    expect(render(old)).not.toMatch(/msg--refused/);
  });
});

/**
 * What a message carrying files looks like.
 *
 * The rendering is deliberately asymmetric -- an image is shown, a text file is
 * a chip -- and the two must not share a row. A capped screenshot is 260px tall
 * and a chip is 32px, and a flex row's cross-axis default is `stretch`, so the
 * first version of this grew the CSV chip to the full height of the screenshot
 * beside it with its name floating in the middle. A row per kind means every
 * item in a row is the same height and there is no cross-axis question to get
 * wrong.
 */
function attachment(patch: Partial<Attachment>): Attachment {
  return {
    id: 'att_1',
    messageId: 'msg_1',
    kind: 'image',
    name: 'shot.png',
    mediaType: 'image/png',
    bytes: 1024,
    sha256: 'a'.repeat(64),
    createdAt: new Date().toISOString(),
    ...patch,
  };
}

describe('a message with files on it', () => {
  it('keeps images and text files in separate rows', () => {
    const html = render(message({ bodyMd: 'here' }), [
      attachment({ id: 'att_img' }),
      attachment({
        id: 'att_csv',
        kind: 'text',
        name: 'timings.csv',
        mediaType: 'text/csv',
        sha256: 'b'.repeat(64),
      }),
    ]);

    const rows = html.split('msg__att-row').length - 1;
    expect(rows, 'an image and a text file shared one row').toBe(2);
    // And each row holds only its own kind.
    const [, imageRow = '', fileRow = ''] = html.split('msg__att-row');
    expect(imageRow).toMatch(/msg-att-image/);
    expect(imageRow).not.toMatch(/msg-att-file/);
    expect(fileRow).toMatch(/msg-att-file/);
    expect(fileRow).not.toMatch(/msg-att-image/);
  });

  /* One kind on its own must not leave an empty row behind: an empty flex row
     is still a gap, and a thread of screenshots would gain one under each. */
  it('draws no row for a kind that is not there', () => {
    const html = render(message({ bodyMd: 'here' }), [attachment({})]);
    expect(html.split('msg__att-row').length - 1).toBe(1);
  });

  /*
   * This used to assert an `<a href="/attachments/<sha>">` on a file chip.
   * That link is deliberately gone.
   *
   * It pointed at a route that serves every blob as
   * `application/octet-stream`, so following it in a browser saved a file
   * named after its SHA-256 -- and in the desktop shell, which registers no
   * download handler on the webview, following it did NOTHING AT ALL. The
   * chip looked like a control and was inert. It opens the viewer now.
   */
  it('makes a file chip a control, not a link to a route that does nothing', () => {
    const html = render(message({ bodyMd: 'here' }), [
      attachment({
        id: 'att_csv',
        kind: 'text',
        name: 'timings.csv',
        mediaType: 'text/csv',
        sha256: 'b'.repeat(64),
      }),
    ]);
    expect(html).toContain('msg-att-file');
    expect(html).toContain('timings.csv');
    expect(html).toContain('<button');
    /* The dead href, asserted absent so it cannot come back. */
    expect(html).not.toContain(`href="${'b'.repeat(64)}`);
    expect(html).not.toContain('/attachments/');
  });

  /*
   * An image is fetched and re-typed before it is shown (see
   * lib/attachmentUrl.ts), so on a server render -- where no effect has run --
   * what exists is the held space, not the picture. Pinning this stops the
   * placeholder being "optimised away" by someone who reads a bare <span> as
   * dead code.
   */
  it('holds space for an image until its bytes arrive', () => {
    const html = render(message({ bodyMd: 'here' }), [attachment({ name: 'ci-run.png' })]);
    expect(html).toMatch(/msg-att-image is-loading/);
  });

  /*
   * A message that is one screenshot and no words has an empty body forever.
   * Without this the "Working" dots spin under it for the life of the thread.
   */
  it('does not claim to be still working when the words are the file', () => {
    expect(render(message({ bodyMd: '' }), [attachment({})])).not.toMatch(/Working/);
    expect(render(message({ bodyMd: '' }), [])).toMatch(/Working/);
  });
});

describe('keeping a reply as a document', () => {
  it('is offered for structured or long replies, not for a one-liner', async () => {
    const { worthKeeping } = await import('./MessageRow.js');
    expect(worthKeeping('Sure, done.')).toBe(false);
    expect(worthKeeping('## Findings\n\nOne.')).toBe(true);
    expect(worthKeeping('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(true);
    expect(worthKeeping('x'.repeat(1300))).toBe(true);
  });
});

describe('noticeText', () => {
  it('shows the scheduler’s Markdown notice as one plain line', () => {
    expect(noticeText('**Schedule: Daily summary for #ops**\n\n_Started on schedule._')).toBe('Schedule: Daily summary for #ops · Started on schedule.');
    expect(noticeText('**Workflow: Close the month**\n\n_Started manually._\n\n3 steps, one after another.')).toBe(
      'Workflow: Close the month · Started manually. · 3 steps, one after another.',
    );
  });

  it('leaves names with underscores and code alone', () => {
    expect(noticeText('Ran `read_file` on payout_export.csv')).toBe('Ran `read_file` on payout_export.csv');
  });
});

/*
 * 2026-11-01: the orb that stood beside the author while a reply was written
 * is gone. The author's own face says it -- one face, never two marks.
 */
describe('a reply still being written', () => {
  const run = (status: Run['status']): Run =>
    ({ id: 'run_1', messageId: 'msg_1', threadId: 'th_1', botId: 'bot_ana', status, prompt: '', error: null }) as unknown as Run;

  it.each([
    ['running', 'working'],
    ['awaiting_approval', 'waiting'],
    ['failed', 'stuck'],
  ] as const)('%s: the author is %s, on its own face', (status, lob) => {
    const html = render(message({ bodyMd: '' }), [], [run(status)]);
    expect(html.match(/data-doing=/g)?.length).toBe(1);
    expect(html).toContain(`data-doing="${lob}"`);
    expect(html).not.toContain('<canvas');
  });

  it('done: a still face', () => {
    expect(render(message({}), [], [run('done')])).not.toContain('data-doing=');
  });
});
