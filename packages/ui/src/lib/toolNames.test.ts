import { describe, expect, it } from 'vitest';
import { appName, humanTool, splitToolId, stepLabel } from './toolNames.js';

describe('a tool call, in words', () => {
  it('says the calls everybody meets plainly', () => {
    expect(humanTool('filesystem', 'read_file')).toBe('Read a file');
    expect(humanTool('builtin', 'shell')).toBe('Ran a command');
    expect(humanTool('resend', 'send-email')).toBe('Sent an email with Resend');
    expect(humanTool('builtin', 'write_file')).toBe('Wrote a file');
  });

  it('has a tense for asking, for approval cards', () => {
    expect(humanTool('resend', 'send-email', 'ask')).toBe('Send an email with Resend');
    expect(humanTool('builtin', 'shell', 'ask')).toBe('Run a command');
  });

  it('works on any server/tool_name it has never seen, from the verb', () => {
    expect(humanTool('github', 'create_branch')).toBe('Created a branch in GitHub');
    expect(humanTool('linear', 'create_issue')).toBe('Created an issue in Linear');
    expect(humanTool('stripe-hosted', 'list_payouts')).toBe('Listed payouts in Stripe');
    expect(humanTool('github', 'get_latest_release')).toBe('Looked up the latest release in GitHub');
    expect(humanTool('acme', 'archiveTicket')).toBe('Archived a ticket in Acme');
  });

  it('reads an app relayed through a hub as that app', () => {
    expect(humanTool('zapier', 'gmail_send_email', 'ask')).toBe('Send an email with Gmail');
    expect(humanTool('zapier', 'gmail_find_email')).toBe('Found an email in Gmail');
  });

  it('keeps "fetch" and "search" on an app about the app, not the web', () => {
    expect(humanTool('notion', 'search')).toBe('Searched Notion');
    expect(humanTool('notion', 'fetch')).toBe('Read from Notion');
    expect(humanTool('builtin', 'web_fetch')).toBe('Read a web page');
  });

  it('drops a dangling preposition when the tool names no object', () => {
    expect(humanTool('zapier', 'gmail_reply', 'ask')).toBe('Reply with Gmail');
    expect(humanTool('gmail', 'reply')).toBe('Replied with Gmail');
    expect(humanTool('linear', 'comment')).toBe('Commented in Linear');
    expect(humanTool('gmail', 'reply_email', 'ask')).toBe('Reply to an email with Gmail');
  });

  it('does not say the browser twice', () => {
    expect(humanTool('browser', 'browser_click')).toBe('Clicked on the page');
  });

  it('falls back to the app and the tool’s own words when there is no verb it knows', () => {
    expect(humanTool('higgsfield', 'jobs_wait')).toBe('Used Higgsfield: jobs wait');
  });

  it('never returns an empty string', () => {
    for (const [s, t] of [['', 'x'], ['builtin', '___'], ['a', 'b']] as const) {
      expect(humanTool(s, t).trim().length, `${s}/${t}`).toBeGreaterThan(0);
    }
  });

  it('names apps the way their makers do', () => {
    expect(appName('github')).toBe('GitHub');
    expect(appName('stripe-hosted')).toBe('Stripe');
    expect(appName('google_drive')).toBe('Google Drive');
  });
});

describe('a step, in simple mode', () => {
  it('humanises the raw summary the runtime writes, and keeps one a person wrote', () => {
    const call = { server: 'filesystem', tool: 'read_file' };
    expect(stepLabel('filesystem/read_file', call)).toBe('Read a file');
    expect(stepLabel('Read the manifest to see the pinned versions', call)).toBe(
      'Read the manifest to see the pinned versions',
    );
    expect(stepLabel('resend/send-email')).toBe('Sent an email with Resend');
    expect(stepLabel('Model call')).toBe('Model call');
  });

  it('names the Library file an agent read, by its title, never its id', () => {
    const call = (args: unknown, result: unknown) => ({
      server: 'harness',
      tool: 'read_library_file',
      argsJson: JSON.stringify(args),
      resultJson: result === null ? null : JSON.stringify(result),
    });
    const label = (args: unknown, result: unknown) => stepLabel('harness/read_library_file', call(args, result));
    expect(label({ file: 'art_abc123' }, { name: 'icp.md', title: 'ICP & First-Touch Outreach' })).toBe('Read “ICP & First-Touch Outreach”');
    expect(label({ file: 'art_abc123' }, { name: 'leads.csv' })).toBe('Read “leads.csv”');
    // Still running: what was asked for, unless that is only an id.
    expect(label({ file: 'Q3 review' }, null)).toBe('Read “Q3 review”');
    expect(label({ file: 'art_abc123' }, null)).toBe('Read a file');
    expect(label({}, { name: 'x'.repeat(80) })).toBe(`Read “${'x'.repeat(59)}…”`);
    expect(stepLabel('harness/list_library_files', { server: 'harness', tool: 'list_library_files' })).toBe('Looked through the files');
    // A folder's own reader keeps its plain words.
    expect(stepLabel('filesystem/read_file', { server: 'filesystem', tool: 'read_file' })).toBe('Read a file');
  });

  it("says what update_brief did, from the call's arguments", () => {
    const call = (args: unknown) => ({ server: 'harness', tool: 'update_brief', argsJson: JSON.stringify(args) });
    expect(stepLabel('harness/update_brief', call({ add: { kind: 'decision', text: 'x' } }))).toBe('Noted a decision for the team');
    expect(stepLabel('harness/update_brief', call({ add: { kind: 'fact', text: 'x' } }))).toBe('Noted a fact for the team');
    expect(stepLabel('harness/update_brief', call({ add: { kind: 'question', text: 'x' } }))).toBe('Added an open question');
    expect(stepLabel('harness/update_brief', call({ resolve: 'brf_1' }))).toBe('Marked a question answered');
    expect(stepLabel('harness/update_brief', { server: 'harness', tool: 'update_brief', argsJson: 'nope' })).toBe('Updated the team notes');
  });

  it('splits only what is shaped like a tool id', () => {
    expect(splitToolId('github/create_branch')).toEqual({ server: 'github', tool: 'create_branch' });
    expect(splitToolId('2 files in services/api')).toBeNull();
  });
});

describe('plural objects', () => {
  it('get no article, whichever word is plural', () => {
    expect(humanTool('github', 'list_workflow_runs')).toBe('Listed workflow runs in GitHub');
    expect(humanTool('slack', 'get_user_status')).toBe('Looked up a user status in Slack');
    expect(humanTool('github', 'list_pull_requests')).toBe('Listed pull requests in GitHub');
    expect(humanTool('github', 'list_issues')).toBe('Listed issues in GitHub');
    expect(humanTool('github', 'get_workflow_run')).toBe('Looked up a workflow run in GitHub');
    expect(humanTool('github', 'create_pull_request')).toBe('Created a pull request in GitHub');
  });
});

describe('apps named in two words', () => {
  it('reads Google Calendar relayed through a hub as Google Calendar', () => {
    expect(humanTool('zapier', 'google_calendar_create_detailed_event', 'ask')).toBe('Create an event in Google Calendar');
    expect(humanTool('zapier', 'google_calendar_find_events')).toBe('Found events in Google Calendar');
  });
});

describe('search providers', () => {
  it('says "Searched the web", not the provider', () => {
    expect(humanTool('tavily', 'tavily_search')).toBe('Searched the web');
    expect(humanTool('exa', 'search', 'ask')).toBe('Search the web');
    expect(humanTool('notion', 'search')).toBe('Searched Notion');
  });
});
