import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyApprovalPolicy, ruleFor, type LocalToolSpec, type PermissionAsk, type Repo } from '@harness/core';
import { createLobstackRuntime } from '@harness/runtime';
import { buildFileTools, readProjectText, repoRelative } from './fileTools.js';

/**
 * `edit_file` and `write_file`, against a real directory.
 *
 * The properties under test are the ones a person relies on without seeing:
 * the diff on the card is the change that is written, a path cannot leave the
 * checkout, a CRLF file stays CRLF, and a file that moved after the card was
 * drawn is not written at all.
 */

const REPO = { id: 'repo_1', name: 'site' } as unknown as Repo;

let root: string;
let outside: string;
let edit: LocalToolSpec;
let write: LocalToolSpec;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'lobbot-files-'));
  outside = mkdtempSync(join(tmpdir(), 'lobbot-outside-'));
  [edit, write] = buildFileTools({ repo: REPO, cwd: root }) as [LocalToolSpec, LocalToolSpec];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const README = '# Site\n\nA small site.\n\n## Install\n\nnpm install\n';

/** What an engine does: build the card, then run with what it showed. */
async function approveAndRun(tool: LocalToolSpec, args: unknown): Promise<{ detail: string; out: unknown }> {
  const detail = await tool.detailFor!(args);
  const out = await tool.handler(args, { detail });
  return { detail, out };
}

describe('edit_file', () => {
  it('shows a unified diff of the one change, and writes exactly that', async () => {
    writeFileSync(join(root, 'README.md'), README);
    const args = {
      path: 'README.md',
      old_text: 'A small site.\n',
      new_text: 'A small site.\n\n## Competitor brief — summary\n\nThree rivals, one gap.\n',
      why: 'Add the brief summary',
    };
    const { detail, out } = await approveAndRun(edit, args);
    expect(detail).toBe(
      [
        '--- a/README.md',
        '+++ b/README.md',
        '@@ -2,6 +2,10 @@',
        ' ',
        ' A small site.',
        ' ',
        '+## Competitor brief — summary',
        '+',
        '+Three rivals, one gap.',
        '+',
        ' ## Install',
        ' ',
        ' npm install',
        '',
      ].join('\n'),
    );
    expect(out).toMatchObject({ ok: true, path: 'README.md', created: false });
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe(
      README.replace('A small site.\n', args.new_text),
    );
  });

  it('refuses when old_text is not there, or is there twice, and changes nothing', async () => {
    writeFileSync(join(root, 'a.txt'), 'x\ny\nx\n');
    await expect(edit.detailFor!({ path: 'a.txt', old_text: 'z', new_text: 'q' })).rejects.toThrow(/not found/);
    await expect(edit.detailFor!({ path: 'a.txt', old_text: 'x', new_text: 'q' })).rejects.toThrow(
      /appears 2 times/,
    );
    // Overlapping occurrences are two places too.
    writeFileSync(join(root, 'b.txt'), 'aaa\n');
    await expect(edit.detailFor!({ path: 'b.txt', old_text: 'aa', new_text: 'b' })).rejects.toThrow(
      /appears 2 times/,
    );
    // The handler refuses the same way, whoever calls it.
    await expect(edit.handler({ path: 'a.txt', old_text: 'x', new_text: 'q' })).rejects.toThrow(/appears 2/);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('x\ny\nx\n');
  });

  it('refuses a missing file, an empty old_text, and a change that changes nothing', async () => {
    writeFileSync(join(root, 'a.txt'), 'hello\n');
    await expect(edit.detailFor!({ path: 'nope.txt', old_text: 'a', new_text: 'b' })).rejects.toThrow(
      /no file at nope\.txt\. Use write_file/,
    );
    await expect(edit.detailFor!({ path: 'a.txt', old_text: '', new_text: 'b' })).rejects.toThrow(/old_text was empty/);
    await expect(edit.detailFor!({ path: 'a.txt', old_text: 'hello', new_text: 'hello' })).rejects.toThrow(
      /exactly as it is/,
    );
  });

  it('keeps a CRLF file CRLF, and shows the change without a single \\r', async () => {
    writeFileSync(join(root, 'win.md'), '# Win\r\n\r\nFirst.\r\nLast.\r\n');
    const { detail } = await approveAndRun(edit, {
      path: 'win.md',
      // The model writes LF, as it always does.
      old_text: 'First.\nLast.',
      new_text: 'First.\nMiddle.\nLast.',
    });
    expect(detail).not.toContain('\r');
    expect(detail).toContain('+Middle.');
    expect(readFileSync(join(root, 'win.md'), 'utf8')).toBe('# Win\r\n\r\nFirst.\r\nMiddle.\r\nLast.\r\n');
  });

  it('leaves a mixed-ending file byte for byte outside the change', async () => {
    writeFileSync(join(root, 'mixed.txt'), 'a\r\nb\nc\r\n');
    await approveAndRun(edit, { path: 'mixed.txt', old_text: 'b', new_text: 'B' });
    expect(readFileSync(join(root, 'mixed.txt'), 'utf8')).toBe('a\r\nB\nc\r\n');
  });

  it('keeps a byte-order mark', async () => {
    writeFileSync(join(root, 'bom.txt'), '\uFEFFone\ntwo\n');
    const { detail } = await approveAndRun(edit, { path: 'bom.txt', old_text: 'two', new_text: '2' });
    expect(detail).not.toContain('\uFEFF');
    expect(readFileSync(join(root, 'bom.txt'), 'utf8')).toBe('\uFEFFone\n2\n');
  });

  it('writes nothing when the file changed after the card was drawn', async () => {
    writeFileSync(join(root, 'a.txt'), 'one\ntwo\nthree\n');
    const args = { path: 'a.txt', old_text: 'two', new_text: 'TWO' };
    const detail = await edit.detailFor!(args);
    // Somebody edits the same lines between the card and the click.
    writeFileSync(join(root, 'a.txt'), 'one\ntwo\nthree and a half\n');
    await expect(edit.handler(args, { detail })).rejects.toThrow(/changed on disk after this change was shown/);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree and a half\n');
  });

  it('keeps an unrelated edit far from the hunk, because what was shown still holds', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `l${i}\n`).join('');
    writeFileSync(join(root, 'long.txt'), lines);
    const args = { path: 'long.txt', old_text: 'l2\n', new_text: 'two\n' };
    const detail = await edit.detailFor!(args);
    writeFileSync(join(root, 'long.txt'), lines.replace('l35\n', 'thirty-five\n'));
    await edit.handler(args, { detail });
    const now = readFileSync(join(root, 'long.txt'), 'utf8');
    expect(now).toContain('two\n');
    expect(now).toContain('thirty-five\n');
  });
});

describe('edit_file, with several changes to one file', () => {
  it('makes them in order, in one call, and shows one diff', async () => {
    writeFileSync(join(root, 'README.md'), README);
    const { detail } = await approveAndRun(edit, {
      path: 'README.md',
      edits: [
        { old_text: '# Site', new_text: '# My site' },
        { old_text: 'npm install', new_text: 'pnpm install' },
        // Sees what the ones before it did.
        { old_text: '# My site\n', new_text: '# My site\n\nNew here? Start below.\n' },
      ],
    });
    expect(detail.match(/^\+\+\+ /gm)).toHaveLength(1);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('# My site\n\nNew here? Start below.\n\nA small site.\n\n## Install\n\npnpm install\n');
  });

  it('makes none of them when one can’t be, and says which, and where it probably meant', async () => {
    writeFileSync(join(root, 'README.md'), README);
    const args = { path: 'README.md', edits: [{ old_text: '# Site', new_text: '# My site' }, { old_text: 'A small website.', new_text: 'Big.' }, { old_text: 'npm install', new_text: 'x' }] };
    await expect(edit.handler(args)).rejects.toThrow(/Edit 2 of 3: old_text was not found in README\.md\. Nothing was changed[\s\S]*closest place is line 3:[\s\S]*A small site\./);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe(README);
  });

  it('has a limit, and an empty list is not a change', async () => {
    writeFileSync(join(root, 'README.md'), README);
    await expect(edit.handler({ path: 'README.md', edits: Array.from({ length: 61 }, () => ({ old_text: 'a', new_text: 'b' })) })).rejects.toThrow(/at most 60/);
    await expect(edit.handler({ path: 'README.md', edits: [] })).rejects.toThrow(/old_text was empty/);
  });
});

describe('write_file', () => {
  it('shows a new file as all additions, creates its folders, and ends it with a newline', async () => {
    const { detail, out } = await approveAndRun(write, {
      path: 'docs\\briefs/q3.md',
      content: '# Q3\n\nDone.',
    });
    expect(detail).toBe(['--- /dev/null', '+++ b/docs/briefs/q3.md', '@@ -0,0 +1,3 @@', '+# Q3', '+', '+Done.', ''].join('\n'));
    expect(out).toMatchObject({ ok: true, path: 'docs/briefs/q3.md', created: true });
    expect(readFileSync(join(root, 'docs', 'briefs', 'q3.md'), 'utf8')).toBe('# Q3\n\nDone.\n');
  });

  it('overwrites an existing CRLF file as CRLF, with a diff against what is there', async () => {
    writeFileSync(join(root, 'notes.txt'), 'keep\r\nold\r\n');
    const { detail } = await approveAndRun(write, { path: 'notes.txt', content: 'keep\nnew\n' });
    expect(detail).toContain('--- a/notes.txt');
    expect(detail).toContain('-old');
    expect(detail).toContain('+new');
    expect(readFileSync(join(root, 'notes.txt'), 'utf8')).toBe('keep\r\nnew\r\n');
  });

  it('refuses to overwrite a file that changed after the card was drawn', async () => {
    writeFileSync(join(root, 'a.txt'), 'first\n');
    const args = { path: 'a.txt', content: 'mine\n' };
    const detail = await write.detailFor!(args);
    writeFileSync(join(root, 'a.txt'), 'theirs\n');
    await expect(write.handler(args, { detail })).rejects.toThrow(/changed on disk/);
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('theirs\n');
  });

  it('refuses a "new" file that appeared after the card was drawn', async () => {
    const args = { path: 'new.txt', content: 'mine\n' };
    const detail = await write.detailFor!(args);
    writeFileSync(join(root, 'new.txt'), 'theirs\n');
    await expect(write.handler(args, { detail })).rejects.toThrow(/changed on disk/);
    expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('theirs\n');
  });
});

describe('the path stays in the checkout', () => {
  const refused = async (path: string, pattern: RegExp) => {
    await expect(write.detailFor!({ path, content: 'x' })).rejects.toThrow(pattern);
    await expect(write.handler({ path, content: 'x' })).rejects.toThrow(pattern);
  };

  it('refuses absolute paths, on either platform’s spelling', async () => {
    await refused(join(outside, 'x.txt'), /relative to the repository root/);
    await refused('C:\\Windows\\x.txt', /relative to the repository root/);
    await refused('C:x.txt', /relative to the repository root/);
    await refused('\\\\server\\share\\x.txt', /relative to the repository root/);
  });

  it('refuses .. anywhere in the path', async () => {
    await refused('../x.txt', /without "\.\."/);
    await refused('docs/../../x.txt', /without "\.\."/);
    await refused('docs\\..\\..\\x.txt', /without "\.\."/);
  });

  it('refuses anything under .git, in any case', async () => {
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git', 'config'), '[core]\n');
    await refused('.git/config', /under \.git/);
    await refused('.GIT/hooks/pre-commit', /under \.git/);
    await refused('sub/.git/config', /under \.git/);
    expect(readFileSync(join(root, '.git', 'config'), 'utf8')).toBe('[core]\n');
  });

  it('refuses a symlink that leads out, as a file or as a folder, without saying where', async () => {
    writeFileSync(join(outside, 'secret.txt'), 'secret\n');
    symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'));
    symlinkSync(outside, join(root, 'out'));
    for (const path of ['link.txt', 'out/secret.txt', 'out/new/deeper.txt']) {
      const err = await Promise.resolve(write.detailFor!({ path, content: 'x' })).then(
        () => null,
        (e: Error) => e,
      );
      expect(err?.message, path).toMatch(/outside the repository/);
      // Lesson 23: a refusal is read by the model, so it must not be an oracle.
      expect(err?.message, path).not.toContain(outside);
    }
    await expect(
      edit.detailFor!({ path: 'link.txt', old_text: 'secret', new_text: 'x' }),
    ).rejects.toThrow(/outside the repository/);
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('secret\n');
    expect(existsSync(join(outside, 'new'))).toBe(false);
  });

  it('refuses a dangling link used as a folder', async () => {
    symlinkSync(join(outside, 'not-yet'), join(root, 'dangling'));
    await refused('dangling/x.txt', /outside the repository/);
    expect(existsSync(join(outside, 'not-yet'))).toBe(false);
  });

  it('refuses a symlink into .git', async () => {
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    symlinkSync(join(root, '.git', 'HEAD'), join(root, 'head'));
    await refused('head', /outside the repository/);
  });
});

describe('what the card says', () => {
  it('keys "always allow" on the one file, repo-relative, forward slashes', () => {
    expect(edit.targetFor!({ path: '.\\src\\app.ts' })).toBe('src/app.ts');
    expect(write.targetFor!({ path: 'docs//a.md' })).toBe('docs/a.md');
    // Unusable paths give no target; the engine falls back to the tool name,
    // and the call is refused before any card exists.
    expect(edit.targetFor!({ path: '../x' })).toBe('');
    expect(repoRelative('a/./b')).toEqual({ rel: 'a/b', segments: ['a', 'b'] });
  });

  it('leads with the why, capped, and says Change or Create without one', () => {
    writeFileSync(join(root, 'README.md'), README);
    expect(edit.intentionFor!({ path: 'README.md', why: '  Add the\nsummary  ' })).toBe('Add the summary');
    expect(edit.intentionFor!({ path: 'README.md' })).toBe('Change README.md');
    expect(write.intentionFor!({ path: 'README.md' })).toBe('Change README.md');
    expect(write.intentionFor!({ path: 'docs/new.md' })).toBe('Create docs/new.md');
    const long = edit.intentionFor!({ path: 'README.md', why: 'x'.repeat(300) });
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('…')).toBe(true);
  });

  it('is a write, never read-only', () => {
    for (const t of [edit, write]) {
      expect(t.kind).toBe('write');
      expect(t.readOnly).toBe(false);
    }
  });
});

/*
 * THE WHOLE PATH ON THE DEFAULT ENGINE.
 *
 * The Gateway adapter builds the ask from the tool's own hooks, and the policy
 * decides on it. This drives the real adapter with a scripted model, so the
 * assertions are about the ask a person would actually be shown -- and about
 * what an unattended run does with it, which must not have moved.
 */
describe('edit_file on the Gateway engine', () => {
  function sse(frames: unknown[]): Response {
    const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
    return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }
  const usage = { choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 }, model: 'm' };

  async function askFor(args: Record<string, unknown>): Promise<{
    ask: PermissionAsk | null;
    decide: (d: 'approve_once' | 'deny') => Promise<void>;
    results: string[];
  }> {
    const bodies: string[] = [];
    let round = 0;
    const rt = createLobstackRuntime({
      apiKey: 'lsk_live_test',
      fetchImpl: async (url, init) => {
        if (String(url).includes('/models')) {
          return new Response(JSON.stringify({ data: [] }), { status: 200 });
        }
        bodies.push(String((init as RequestInit).body));
        round += 1;
        return round === 1
          ? sse([
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        { index: 0, id: 'call_e', function: { name: 'edit_file', arguments: JSON.stringify(args) } },
                      ],
                    },
                  },
                ],
              },
              usage,
            ])
          : sse([{ choices: [{ delta: { content: 'done' } }] }, usage]);
      },
    });
    const s = await rt.startSession({
      threadId: 'th',
      botId: 'bot',
      systemPrompt: '',
      model: 'auto',
      mcpServers: [],
      localTools: [edit, write],
    });
    let ask: PermissionAsk | null = null;
    s.on((e) => {
      if (e.type === 'permission') ask = e.ask;
    });
    const turn = s.send('go');
    await new Promise((r) => setTimeout(r, 30));
    return {
      ask,
      results: bodies,
      decide: async (d) => {
        if (ask) s.decide((ask as PermissionAsk).requestId, { decision: d });
        await turn;
      },
    };
  }

  it('asks with the why, the file, and the diff -- and a scheduled run is still refused', async () => {
    writeFileSync(join(root, 'README.md'), README);
    const run = await askFor({
      path: 'README.md',
      old_text: 'A small site.\n',
      new_text: 'A small site.\n\n## Competitor brief — summary\n',
      why: 'Add the competitor brief summary',
    });
    const ask = run.ask as PermissionAsk | null;
    expect(ask).not.toBeNull();
    expect(ask!.kind).toBe('write');
    expect(ask!.readOnly).toBe(false);
    expect(ask!.intention).toBe('Add the competitor brief summary');
    expect(ask!.target).toBe('README.md');
    expect(ask!.detail.startsWith('--- a/README.md\n+++ b/README.md\n@@')).toBe(true);
    expect(ask!.detail).toContain('+## Competitor brief — summary');

    // Unattended: denied on both asking policies, and a rule granted earlier
    // does not change that. Only "Never ask" lets it through, as for any write.
    const rule = new Set([ruleFor(ask!)]);
    for (const policy of ['ask_on_write', 'ask_always'] as const) {
      expect(applyApprovalPolicy(policy, ask!, rule, { unattended: true }).action).toBe('auto_deny');
    }
    expect(applyApprovalPolicy('auto', ask!, new Set(), { unattended: true }).action).toBe('auto_approve');
    // With a person there, it asks; "always allow" covers this file and no other.
    expect(applyApprovalPolicy('ask_on_write', ask!, new Set(), { unattended: false }).action).toBe('ask');
    expect(applyApprovalPolicy('ask_on_write', { ...ask!, target: 'src/app.ts' }, rule, { unattended: false }).action).toBe(
      'ask',
    );

    await run.decide('approve_once');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('## Competitor brief — summary');
  });

  it('does not ask at all when the change cannot be shown, and tells the model why', async () => {
    writeFileSync(join(root, 'README.md'), README);
    const run = await askFor({ path: 'README.md', old_text: 'not in the file', new_text: 'x' });
    expect(run.ask).toBeNull();
    await run.decide('approve_once');
    expect(run.results[1]).toContain('old_text was not found in README.md');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe(README);
  });

  it('writes nothing when the file moves between the card and the click', async () => {
    writeFileSync(join(root, 'README.md'), README);
    const run = await askFor({ path: 'README.md', old_text: 'npm install', new_text: 'pnpm install' });
    expect(run.ask).not.toBeNull();
    writeFileSync(join(root, 'README.md'), README.replace('## Install', '## Setup'));
    await run.decide('approve_once');
    expect(run.results[1]).toContain('changed on disk after this change was shown');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('npm install');
  });
});

describe('a .env file, whose values the agent never sees', () => {
  const ENV = 'PORT=4100\nDB_PASSWORD=plum-otter-91\n';

  it('is not overwritten with the word that hid them', async () => {
    writeFileSync(join(root, '.env'), ENV);
    for (const [tool, args] of [
      [write, { path: '.env', content: 'PORT= [hidden]\nDB_PASSWORD= [hidden]\nNEW=1\n' }],
      [write, { path: '.env', content: 'PORT=4100\nDB_PASSWORD=[redacted]\n' }],
      [edit, { path: '.env', old_text: 'PORT=4100', new_text: 'PORT=[hidden]\nNEW=1' }],
    ] as const) {
      await expect(tool.handler(args)).rejects.toThrow(/hidden from you/);
      expect(readFileSync(join(root, '.env'), 'utf8')).toBe(ENV);
    }
  });

  it('is not quoted back when an edit misses, nor read for another tool', async () => {
    writeFileSync(join(root, '.env'), ENV);
    const said = await edit.handler({ path: '.env', old_text: 'DB_PASSWORD=plum-otter-90', new_text: 'x' }).then(() => '', (e: Error) => e.message);
    expect(said).toMatch(/not found/);
    expect(said).not.toContain('91');
    expect(() => readProjectText(root, '.env')).toThrow(/passwords and keys/);
  });

  it('can still be added to, and other files may say [hidden]', async () => {
    writeFileSync(join(root, '.env'), ENV);
    await approveAndRun(edit, { path: '.env', old_text: 'PORT=4100', new_text: 'PORT=4100\nNEW=1' });
    expect(readFileSync(join(root, '.env'), 'utf8')).toContain('NEW=1\nDB_PASSWORD=plum-otter-91');
    await approveAndRun(write, { path: 'notes.md', content: 'The value is [hidden].\n' });
    expect(readFileSync(join(root, 'notes.md'), 'utf8')).toContain('[hidden]');
  });
});
