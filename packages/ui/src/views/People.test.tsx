import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { AccessView, Approval, Bootstrap, Run } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalCard } from '../components/ApprovalCard.js';
import { RunCard } from '../components/RunCard.js';
import { whoseAccount } from '../lib/connector.js';
import { PeopleSection } from './Settings.js';

/**
 * A server several people use, as the window shows it.
 *
 * The daemon enforces who may approve; these prove the window says the same
 * thing before anybody presses a button -- and that a single-user install,
 * where `shared` is false, shows none of it.
 */

const ISO = '2026-09-29T09:00:00.000Z';

function render(node: ReactNode, access: AccessView | null, storage: Partial<Bootstrap['storage']> = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({
    ready: true,
    status: 'open',
    access,
    storage: { dataDir: '/data', dbFile: '/data/w.db', logFile: null, remote: false, problems: [], ...storage },
  });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>,
  );
}

function approval(over: Partial<Approval> = {}): Approval {
  return {
    id: 'apr_1',
    runId: 'run_1',
    threadId: 'th_1',
    botId: 'bot_1',
    requestId: 'r1',
    kind: 'write',
    intention: 'Write the summary to notes.md',
    target: 'notes.md',
    detail: '',
    detailJson: null,
    state: 'pending',
    initiator: 'person',
    decidedBy: null,
    startedBy: 'Maaz',
    decidedByName: null,
    rememberRule: null,
    decidedAt: null,
    createdAt: ISO,
    ...over,
  };
}

const asBrandon: AccessView = { you: { name: 'Brandon', role: 'admin' }, shared: true };
const asMaaz: AccessView = { you: { name: 'Maaz', role: 'member' }, shared: true };
const alone: AccessView = { you: { name: 'Owner', role: 'admin' }, shared: false };

/** The markup of the button whose text is `label`, opening tag included. */
function button(html: string, label: string): string {
  const at = html.indexOf(`${label}</button>`);
  if (at < 0) throw new Error(`no ${label} button`);
  return html.slice(html.lastIndexOf('<button', at), at);
}

describe('an approval card on a shared server', () => {
  it('greys out Approve for somebody who did not start the run, and says who can', () => {
    const html = render(<ApprovalCard approval={approval()} />, asBrandon);
    expect(html).toContain('Only Maaz can approve this. You can deny it or stop the run.');
    expect(button(html, 'Approve')).toContain('disabled');
    expect(button(html, 'Allow in this conversation')).toContain('disabled');
    // Deny stays open to everyone.
    expect(button(html, 'Deny')).not.toContain('disabled');
    expect(html).toContain('Started by Maaz');
  });

  it('leaves Approve alone for the person who started it', () => {
    const html = render(<ApprovalCard approval={approval()} />, asMaaz);
    expect(html).not.toContain('can approve this');
    expect(button(html, 'Approve')).not.toContain('disabled');
  });

  it('says who approved it', () => {
    const html = render(
      <ApprovalCard approval={approval({ state: 'granted', decidedBy: 'person', decidedByName: 'Maaz', decidedAt: ISO })} />,
      asBrandon,
    );
    expect(html).toContain('Approved by Maaz');
  });

  it('shows none of it on a single-user install', () => {
    const pending = render(<ApprovalCard approval={approval({ startedBy: 'Owner' })} />, alone);
    expect(pending).not.toContain('Started by');
    expect(pending).not.toContain('can approve this');
    expect(button(pending, 'Approve')).not.toContain('disabled');

    const decided = render(
      <ApprovalCard approval={approval({ state: 'granted', decidedBy: 'person', decidedByName: 'Owner', decidedAt: ISO })} />,
      alone,
    );
    expect(decided).toContain('Approved');
    expect(decided).not.toContain('Approved by');

    // And an older daemon, which sends no access at all.
    expect(render(<ApprovalCard approval={approval()} />, null)).not.toContain('Started by');
  });
});

describe('a run on a shared server', () => {
  const run: Run = {
    id: 'run_1',
    messageId: 'msg_1',
    threadId: 'th_1',
    botId: 'bot_1',
    status: 'done',
    prompt: 'p',
    error: null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: 0,
    startedAt: ISO,
    endedAt: ISO,
    routineId: null,
    initiator: 'person',
    startedBy: 'Maaz',
  };

  it('says who started it, and only when the server is shared', () => {
    expect(render(<RunCard run={run} />, asBrandon)).toContain('Started by Maaz');
    expect(render(<RunCard run={run} />, alone)).not.toContain('Started by');
  });
});

describe('whose account a connector uses', () => {
  it('names the account a sign-in returned, then who connected it, and never guesses', () => {
    expect(whoseAccount({ configJson: '{"owner":"maaz-k"}', addedBy: 'Maaz' })).toBe(
      'Signs in as @maaz-k. Connected by Maaz.',
    );
    expect(whoseAccount({ configJson: '{"owner":"maaz-k"}', addedBy: null })).toBe('Signs in as @maaz-k.');
    expect(whoseAccount({ configJson: '{}', addedBy: 'Maaz' })).toBe(
      'Connected by Maaz, so it uses the account they signed in with.',
    );
    expect(whoseAccount({ configJson: '{}', addedBy: null })).toMatch(/not recorded/);
  });
});

describe('Settings › People with access', () => {
  const list = {
    owner: 'Brandon',
    people: [
      { name: 'Maaz', role: 'member' as const, createdAt: ISO, lastUsedAt: ISO },
      { name: 'Ana', role: 'admin' as const, createdAt: ISO, lastUsedAt: null },
    ],
  };

  it('lists everyone with access, and lets an admin add and remove', () => {
    const html = render(<PeopleSection initialList={list} />, asBrandon, { remote: true });
    expect(html).toContain('People with access');
    expect(html).toContain('Brandon');
    expect(html).toContain('Admin · the server’s own token');
    expect(html).toContain('Maaz');
    expect(html).toContain('Member · last used');
    expect(html).toContain('Admin · not used yet');
    expect(html).toContain('Add a person');
    expect(html.match(/>Remove</g)?.length).toBe(2);
  });

  it('lets a member see who has access but not change it', () => {
    const html = render(<PeopleSection initialList={list} />, asMaaz, { remote: true });
    expect(html).toContain('Maaz<span class="people__you"> (you)</span>');
    expect(html).not.toContain('Add a person');
    expect(html).not.toContain('>Remove<');
  });

  it('shows a new token once, with Copy', () => {
    const html = render(
      <PeopleSection initialList={list} initialToken={{ name: 'Maaz', token: 'lbp_example' }} />,
      asBrandon,
      { remote: true },
    );
    expect(html).toContain('lbp_example');
    expect(html).toContain('Copy');
    expect(html).toContain('This is the only time it is shown');
  });

  it('is not there on a laptop’s own daemon, where there is nobody to let in', () => {
    expect(render(<PeopleSection initialList={{ owner: 'Owner', people: [] }} />, alone, { remote: false })).toBe('');
    expect(render(<PeopleSection initialList={list} />, null, { remote: true })).toBe('');
  });
});
