import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Approval, Bot } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { LOCAL_FILE_APPROVALS, fixtureFolderGrants } from '../client/fixtures/localFiles.js';
import { stepLabel } from '../lib/toolNames.js';
import { FolderList } from '../views/Permissions.js';
import { ApprovalCard } from './ApprovalCard.js';

/*
 * Files on the computer (server localFiles.ts): the card says who wants to
 * read what in plain words, and offers Allow once / Allow this folder for the
 * agent / Deny; a .env file only Allow once. Settings › Permissions lists the
 * folders with a way to take each back.
 */

const ledger = { id: 'bot_ledger', name: 'Ledger' } as Bot;
const card = LOCAL_FILE_APPROVALS[0]!;

function render(approval: Approval, simple: boolean): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', bots: [ledger], simple });
  const html = renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ApprovalCard approval={approval} />
    </RuntimeProvider>,
  );
  transport.close();
  return html;
}

describe('the card asking to read a file on the computer', () => {
  it('says it plainly, with Allow once, Approve and remember… (this folder), and Deny', () => {
    for (const simple of [true, false]) {
      const html = render(card, simple);
      expect(html).toContain('Ledger wants to read Desktop/Q3 plan.docx');
      expect(html).toContain('wants to read a file on your computer');
      expect(html).toContain('Allow once');
      expect(html).toContain('Approve and remember…');
      expect(html).toContain('>Not Now<');
      // The target is the daemon's key, never shown as it is.
      expect(html).not.toContain('file:/Users');
    }
    expect(render(card, false)).toContain('/Users/sam/Desktop/Q3 plan.docx');
    expect(render(card, true)).not.toContain('/Users/sam/Desktop/Q3 plan.docx');
  });

  it('offers a .env file only once', () => {
    const env: Approval = {
      ...card,
      intention: 'Ledger wants to read Projects/api/.env',
      target: 'file:/Users/sam/Projects/api/.env',
      detail: '/Users/sam/Projects/api/.env\n1 KB\nA settings file that usually holds keys: its values are hidden from the agent.',
      detailJson: JSON.stringify({ kind: 'files', canRememberForSession: false }),
    };
    const html = render(env, false);
    expect(html).toContain('Allow once');
    expect(html).not.toContain('Allow this folder');
    expect(html).toContain('its values are hidden from the agent');
  });
});

describe('a step that read a file on the computer', () => {
  it('says what and from where', () => {
    const call = (tool: string, args: unknown, result: unknown) => ({ server: 'harness', tool, argsJson: JSON.stringify(args), resultJson: JSON.stringify(result) });
    expect(stepLabel('harness/read_local_file', call('read_local_file', { path: 'Documents/Q3 plan.docx' }, { name: 'Q3 plan.docx', place: 'Documents' }))).toBe('Read “Q3 plan.docx” from Documents');
    expect(stepLabel('harness/read_local_file', call('read_local_file', { path: '~/Desktop/a.txt' }, null))).toBe('Read “a.txt”');
    expect(stepLabel('harness/list_local_folder', call('list_local_folder', { path: 'Desktop' }, { place: 'Desktop', path: 'Desktop' }))).toBe('Looked in Desktop');
  });
});

describe('Settings › Permissions › Folders', () => {
  it('lists each folder with its agent and a way to take it back', () => {
    const html = renderToStaticMarkup(
      <FolderList grants={fixtureFolderGrants.slice(0, 2)} bots={[ledger, { id: 'bot_repo', name: 'Repo Watcher' } as Bot]} onRemove={() => undefined} />,
    );
    expect(html).toContain('Folders on this computer');
    expect(html).toContain('/Users/sam/Documents');
    expect(html).toContain('Ledger reads it without asking');
    expect(html.match(/>Remove</g)?.length).toBe(2);
    expect(renderToStaticMarkup(<FolderList grants={[]} bots={[]} onRemove={() => undefined} />)).toContain('No folders allowed.');
  });
});
