import { describe, expect, it } from 'vitest';
import { isEchoOfOurTool, outsideStepDetail, outsideStepLabel } from './outsideSteps.js';
import { stepLabel } from './toolNames.js';

/*
 * The calls below are the shapes the engine records for each agent's own
 * program (runtime acp.ts `startCall`), taken from real turns recorded with
 * scripts/receipt-check.mjs: Claude Code names its tool ("Write"), Codex and
 * Hermes give the protocol's kind ("edit"), and every one gives a title,
 * the paths, and the command or diff when there is one.
 */
const call = (server: string, tool: string, args: Record<string, unknown>) => ({ server, tool, argsJson: JSON.stringify(args) });
const diffNew = '--- /dev/null\n+++ b/hello.txt\n@@ -0,0 +1,1 @@\n+hello from the agent\n';

describe("an outside agent's own step, in plain words", () => {
  it('says what Claude Code, Codex and Hermes really sent, with no tool ids', () => {
    // Claude Code: its own tool name, a diff that makes a new file.
    expect(stepLabel('acp:claude-code/Write', call('acp:claude-code', 'Write', { title: 'Write hello.txt', diff: diffNew, paths: ['hello.txt'] }))).toBe('Created hello.txt');
    // Codex: the protocol's kind.
    expect(stepLabel('acp:codex/edit', call('acp:codex', 'edit', { title: 'Editing files', diff: diffNew, paths: ['hello.txt'] }))).toBe('Created hello.txt');
    // Hermes: the kind, a path, no diff on the call itself.
    expect(stepLabel('acp:hermes/edit', call('acp:hermes', 'edit', { title: 'write: /work/hello.txt', paths: ['hello.txt'] }))).toBe('Edited hello.txt');
    // Copilot: the same shapes.
    expect(stepLabel('acp:copilot/edit', call('acp:copilot', 'edit', { title: 'Create hello.txt', diff: diffNew, paths: ['hello.txt'] }))).toBe('Created hello.txt');
  });

  it('counts files: "Edited 3 files"', () => {
    const three = call('acp:codex', 'edit', { title: 'Editing files', paths: ['src/a.ts', 'src/b.ts', 'README.md'] });
    expect(outsideStepLabel(three)).toBe('Edited 3 files');
    expect(outsideStepDetail(three)).toBe('a.ts, b.ts, README.md');
    expect(outsideStepLabel(call('acp:claude-code', 'Edit', { title: 'Edit src/app.ts', paths: ['src/app.ts'] }))).toBe('Edited app.ts');
    expect(outsideStepLabel(call('acp:codex', 'delete', { paths: ['old.txt'] }))).toBe('Deleted old.txt');
  });

  it('says a command by what it is for: "Ran the tests"', () => {
    const cmd = (command: string, agent = 'claude-code', tool = 'Bash') => outsideStepLabel(call(`acp:${agent}`, tool, { title: command, command }));
    expect(cmd('npm test')).toBe('Ran the tests');
    expect(cmd('pnpm --filter web test', 'codex', 'execute')).toBe('Ran the tests');
    expect(cmd('npm install test-utils')).toBe('Installed packages');
    expect(cmd('pnpm test --run', 'codex', 'execute')).toBe('Ran the tests');
    expect(cmd('pytest -q', 'hermes', 'execute')).toBe('Ran the tests');
    expect(cmd('cargo test', 'copilot', 'execute')).toBe('Ran the tests');
    expect(cmd('npm run build')).toBe('Built the project');
    expect(cmd('npm install left-pad')).toBe('Installed packages');
    expect(cmd('git status')).toBe('Looked at the changes');
    expect(cmd('git commit -m "x"')).toBe('Saved a commit');
    expect(cmd('ls -la')).toBe('Ran a command');
    // Codex puts its command in the call's input.
    expect(outsideStepLabel(call('acp:codex', 'execute', { title: 'Run', input: { command: ['npm', 'test'] } }))).toBe('Ran the tests');
    expect(outsideStepDetail(call('acp:codex', 'execute', { title: 'Run', input: { command: ['npm', 'test'] } }))).toBe('npm test');
  });

  it('says reads, searches and the rest plainly', () => {
    expect(outsideStepLabel(call('acp:claude-code', 'Read', { title: 'Read README.md', paths: ['README.md'] }))).toBe('Read README.md');
    expect(outsideStepLabel(call('acp:codex', 'search', { title: 'Search' }))).toBe('Searched the files');
    expect(outsideStepLabel(call('acp:claude-code', 'WebFetch', { title: 'Fetch' }))).toBe('Read a web page');
    expect(outsideStepLabel(call('acp:claude-code', 'TodoWrite', { title: 'Update todos' }))).toBe('Updated its plan');
    expect(outsideStepLabel(call('acp:hermes', 'other', { title: 'something new' }))).toBe('Used one of its own tools');
  });

  it("says one of its own connectors' tools as that app's", () => {
    expect(stepLabel('acp:claude-code/mcp__github__create_issue', call('acp:claude-code', 'mcp__github__create_issue', { title: 'mcp__github__create_issue' }))).toBe('Created an issue in GitHub');
  });

  it("knows the agent's echo of a call to Lobstack's own tools, which the receipt shows once", () => {
    expect(isEchoOfOurTool(call('acp:claude-code', 'other', { title: 'mcp__lobstack-a1b2c3__remember' }))).toBe(true);
    expect(isEchoOfOurTool(call('acp:claude-code', 'mcp__lobstack-a1b2c3__remember', {}))).toBe(true);
    expect(isEchoOfOurTool(call('acp:claude-code', 'mcp__github__create_issue', {}))).toBe(false);
    expect(isEchoOfOurTool(call('local', 'remember', {}))).toBe(false);
  });

  it("a step that didn't work is said in words too: never `acp:hermes/edit — failed` (found on the Windows runner)", () => {
    expect(stepLabel('acp:hermes/edit — failed', call('acp:hermes', 'edit', { paths: ['hello.txt'] }))).toBe('Edited hello.txt');
    expect(stepLabel('local/agent_status — failed', call('local', 'agent_status', {}))).toBe('Used agent status');
    expect(stepLabel('builtin/shell — not done (dry run)', call('builtin', 'shell', {}))).toBe('Ran a command');
  });

  it('leaves every other server to the usual words', () => {
    expect(outsideStepLabel(call('lobstack', 'write_file', {}))).toBeNull();
    expect(stepLabel('builtin/shell', call('builtin', 'shell', {}))).toBe('Ran a command');
  });
});
