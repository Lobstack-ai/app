import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntime, PermissionAsk } from '@harness/core';
import { actionName, answer, describe as describeApp, fingerprint, match, type AppTool } from './apps.js';
import { createAstacRuntime } from './engine.js';
import { filesDir, keepProgram, keepSettings } from './folder.js';
import { install, type AgentPowers } from './language.js';

/**
 * Real programs against the real apps' own lists of actions: Slack's, Linear's
 * and Notion's servers were run and asked, and GitHub's is from its repository.
 * What they answer is made up here, in the shape their source writes.
 */

const fixtures = fileURLToPath(new URL('../__fixtures__/', import.meta.url));
const APPS = JSON.parse(readFileSync(join(fixtures, 'recorded/astac-apps.json'), 'utf8')) as Record<string, AppTool[]>;
const program = (n: string): string => readFileSync(join(fixtures, `astac/${n}.astc`), 'utf8');
/** What the daemon has reviewed (server catalog.ts `REVIEWED_READS`). */
const READS: Record<string, string[]> = {
  slack: ['slack_list_channels', 'slack_get_channel_history'],
  linear: ['search_issues'],
  notion: ['API-post-search'],
};
const known = (app: string): AppTool[] => APPS[app]!.map((t) => ({ ...t, readOnly: t.readOnly || (READS[app]?.includes(t.tool) ?? false) }));

let dir: string;
let runtime: AgentRuntime | null = null;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'astac-apps-'));
});
afterEach(async () => {
  await runtime?.stop();
  rmSync(dir, { recursive: true, force: true });
});

function put(source: string, app: string): AgentPowers {
  const r = install({ source, files: [], by: 'You', why: '', day: '2026-12-26', install: true });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  keepProgram(dir, r.files);
  const m = match(r.agent.apps[0]!, app, known(app));
  expect(m.problems).toEqual([]);
  keepSettings(dir, r.agent.name, { apps: { [app]: m.pins } });
  return r.agent;
}

async function run(name: string, app: string, answers: Record<string, unknown>, opts: { yes?: boolean; happened?: string; changed?: string } = {}) {
  runtime = createAstacRuntime({ base: () => runtime!, now: () => new Date('2026-12-26T15:41:00Z') });
  const log = join(dir, 'calls.log');
  const s = await runtime.startSession({
    threadId: 'thr_1',
    botId: 'bot_1',
    systemPrompt: '',
    model: `astac:${name}`,
    localTools: [],
    mcpServers: [
      {
        name: app,
        transport: 'stdio',
        command: process.execPath,
        args: [join(fixtures, 'apps-mcp.mjs')],
        env: { APP: app, ANSWERS: JSON.stringify(answers), LOG: log, ...(opts.changed ? { CHANGED: opts.changed } : {}) },
        ...(READS[app] ? { reads: READS[app] } : {}),
      },
    ],
    astac: { dir, timeZone: () => 'America/Chicago', model: () => 'light', happened: () => opts.happened ?? null },
  });
  const asks: PermissionAsk[] = [];
  let text = '';
  s.on((e) => {
    if (e.type === 'message') text = e.text;
    if (e.type === 'permission') {
      asks.push(e.ask);
      s.decide(e.ask.requestId, { decision: opts.yes === false ? 'deny' : 'approve_once' });
    }
  });
  await s.send('Run');
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { tool: string; args: Record<string, unknown> }) : [];
  return { asks, text, calls, changes: calls.filter((c) => !known(app).find((t) => t.tool === c.tool)!.readOnly) };
}

const SLACK = {
  slack_list_channels: { ok: true, channels: [{ id: 'C2', name: 'support' }] },
  slack_get_channel_history: { ok: true, messages: [{ user: 'U1', text: 'How do I reset my key?', ts: '17.1' }, { user: 'U4', text: 'All good.', ts: '17.4' }] },
  slack_reply_to_thread: { ok: true, ts: '18.0' },
};

describe('a job in each app', () => {
  it('Slack: reads without asking, and one card is the real reply', async () => {
    const a = put(program('unanswered'), 'slack');
    const r = await run(a.name, 'slack', SLACK);
    expect(r.asks.map((x) => [x.kind, x.target, x.readOnly, x.canRememberForSession])).toEqual([['mcp', 'slack_reply_to_thread', false, false]]);
    expect(r.asks[0]!.intention).toContain('How do I reset my key?');
    expect(r.changes).toEqual([{ tool: 'slack_reply_to_thread', args: { channel_id: 'C2', thread_ts: '17.1', text: 'Thanks for asking. Someone will answer this today.' } }]);
    expect(r.text).toContain('1 without an answer');
  });

  it('Slack: a no posts nothing, and an answer that says no is a failure', async () => {
    const a = put(program('unanswered'), 'slack');
    expect((await run(a.name, 'slack', SLACK, { yes: false })).changes).toEqual([]);
    await runtime!.stop();
    const r = await run(a.name, 'slack', { slack_list_channels: { ok: false, error: 'missing_scope' } });
    expect(r.text).toContain('slack said no: missing_scope');
  });

  it('GitHub: asks for steps on the bug that has none', async () => {
    const a = put(program('bug-details'), 'github');
    const r = await run(a.name, 'github', { list_issues: { issues: [{ number: 12, title: 'It crashes', labels: ['bug'] }, { number: 14, title: 'Dark mode' }], totalCount: 2 } });
    expect(r.calls[0]).toEqual({ tool: 'list_issues', args: { owner: 'Lobstack-ai', repo: 'app', state: 'OPEN', perPage: 50 } });
    expect(r.changes).toMatchObject([{ tool: 'add_issue_comment', args: { issue_number: 12 } }]);
  });

  it('Notion: a file becomes a page, nested the way Notion wants it', async () => {
    const a = put(program('notes-to-notion'), 'notion');
    expect(a.on).toEqual({ kind: 'file', of: 'notes' });
    const file = join(filesDir(dir, a.name), 'notes/monday.txt');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'Monday\n\nShip it.');
    const found = { object: 'list', results: [{ object: 'page', id: 'p2', properties: { title: { title: [{ plain_text: 'Notes' }] } } }] };
    const r = await run(a.name, 'notion', { 'API-post-search': found, 'API-post-page': { object: 'page', id: 'p3' } }, { happened: 'notes/monday.txt' });
    expect(r.changes).toEqual([
      {
        tool: 'API-post-page',
        args: { parent: { page_id: 'p2' }, properties: { title: [{ text: { content: 'Monday' } }] }, children: [{ type: 'paragraph', paragraph: { rich_text: [{ text: { content: 'Ship it.' } }] } }] },
      },
    ]);
  });

  it('Linear: a row becomes an issue, and plain words are an answer too', async () => {
    const a = put(program('bug-reports'), 'linear');
    const row = JSON.stringify({ Title: 'Export is empty', From: 'Ana', 'What happened': 'No rows', 'How bad': 'High' });
    const r = await run(a.name, 'linear', { search_issues: 'Found 0 issues:\n', create_issue: 'Created issue ENG-8: Export is empty' }, { happened: row });
    expect(r.changes).toEqual([{ tool: 'create_issue', args: { title: 'Export is empty', teamId: 'your-team-id', description: 'No rows\n\nReported by Ana', priority: 2 } }]);
    await runtime!.stop();
    rmSync(join(dir, 'calls.log'));
    const again = await run(a.name, 'linear', { search_issues: 'Found 1 issues:\n- ENG-8: Export is empty' }, { happened: row });
    expect(again.changes).toEqual([]);
    expect(again.text).toContain('already has this one');
  });
});

describe('what was installed is what runs', () => {
  it('an action that has changed since is not used', async () => {
    const a = put(program('unanswered'), 'slack');
    const r = await run(a.name, 'slack', SLACK, { changed: 'slack_reply_to_thread' });
    expect(r.asks).toEqual([]);
    expect(r.changes).toEqual([]);
    expect(r.text).toContain('has changed how reply_to_thread works');
  });

  it('a permanent action asks even when the app says it only reads', async () => {
    const a = put(program('unanswered').replace('fn list_channels(', 'fn list_channels!(').replace('for c in slack.list_channels(200).list("channels") {', 'ask "Look?" { slack.list_channels!(200) }\n    for c in slack.get_channel_history("C2", 5).list("none") {').replace(/test [\s\S]*$/, ''), 'slack');
    const r = await run(a.name, 'slack', SLACK, { yes: false });
    expect(r.asks.map((x) => x.target)).toEqual(['slack_list_channels']);
    expect(r.calls.map((c) => c.tool)).toEqual(['slack_get_channel_history']);
  });

  it('is refused at install for an action that isn’t there, a wrong name, one left out, and a change not marked', () => {
    const go = (fns: string) => {
      const r = install({ source: `app slack {\n${fns}\n}\nagent A {\n  uses slack\n  fn main() { print("x") }\n}`, files: [], by: '', why: '', day: '2026-12-26' });
      if (!r.ok) throw new Error(JSON.stringify(r.problems));
      return match(r.agent.apps[0]!, 'Slack', known('slack')).problems.join('\n');
    };
    expect(go('  fn list_channels(limit: Int) -> Data')).toBe('');
    expect(go('  fn send_message!(text: Text)')).toMatch(/no action called send_message. It has: .*post_message/);
    expect(go('  fn list_channels(max: Int) -> Data')).toContain('doesn’t take anything called max. It takes: limit, cursor');
    expect(go('  fn post_message!(text: Text)')).toContain('also needs channel_id');
    expect(go('  fn post_message(channel_id: Text, text: Text)')).toContain('Declare it as post_message!');
  });
});

describe('the small parts', () => {
  it('names, prints and answers', () => {
    expect([actionName('slack', 'slack_list_channels'), actionName('notion', 'API-post-page'), actionName('notion', 'notion-search'), actionName('x', '2fa')]).toEqual(['list_channels', 'post_page', 'search', '2fa']);
    const t = { tool: 'a', parameters: { type: 'object', properties: { description: { type: 'string', description: 'one' } } } };
    expect(fingerprint(t)).toBe(fingerprint({ ...t, parameters: { properties: { description: { description: 'two', type: 'string' } }, type: 'object' } }));
    // A parameter that happens to be called description still counts.
    expect(fingerprint(t)).not.toBe(fingerprint({ ...t, parameters: { type: 'object', properties: {} } }));
    expect(answer('{"a":1}')).toEqual({ value: { a: 1 } });
    expect(answer('Done')).toEqual({ value: 'Done' });
    for (const bad of ['{"ok":false,"error":"no"}', '{"object":"error","message":"no"}', '{"status":"error","message":"no"}']) expect(answer(bad)).toEqual({ refused: 'no' });
    expect(answer('{"status":"error_free"}')).toHaveProperty('value');
  });

  it('describes an app as declarations the language accepts', () => {
    for (const app of ['slack', 'github', 'linear', 'notion']) {
      const text = describeApp(app, app, known(app), '');
      const r = install({ source: `${text}\nagent A {\n  uses ${app}\n  fn main() { print("x") }\n}`, files: [], by: '', why: '', day: '2026-12-26' });
      expect(r, text).toMatchObject({ ok: true });
      if (r.ok) expect(match(r.agent.apps[0]!, app, known(app)).problems).toEqual([]);
    }
    expect(describeApp('slack', 'Slack', known('slack'), 'reaction')).toContain('fn add_reaction!(channel_id: Text, timestamp: Text, reaction: Text) -> Data');
  });
});
