import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { PackSuggestion, SharedConflict, SharingView, WorkspaceSummary } from '@harness/core';
import { EMPTY_SHARING } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ConflictDialog, SharedBanner } from '../components/SharedBanner.js';
import { SharedLine } from '../components/SharedLine.js';
import { ShareDialog } from '../components/ShareDialog.js';
import { WorkspaceSwitcher } from '../components/WorkspaceSwitcher.js';
import { SharedSection } from './SharedSection.js';
import { parseEmails, sharedAgo, sharedLine } from '../lib/sharing.js';

/*
 * What the window says about shared workspaces. The engine (server/src/sync)
 * decides; these prove the words a person reads are the ones the spec asks
 * for, and that each role sees only what it can do.
 */

const suggestion: PackSuggestion = {
  id: 'shr_coder@2:approvalPolicy',
  itemId: 'shr_coder',
  itemKind: 'bot',
  itemName: 'Coder',
  version: 2,
  field: 'approvalPolicy',
  from: 'ask_on_write',
  to: 'auto',
  patch: { approvalPolicy: 'auto' },
  message: 'Maaz set Coder to Never ask.',
  applyLabel: 'Apply here',
  keepLabel: 'Keep asking',
};

const conflict: SharedConflict = {
  itemId: 'shr_scribe',
  kind: 'bot',
  name: 'Scribe',
  message: 'Maaz changed Scribe 5 minutes ago.',
  editedBy: 'Maaz',
  editedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  deleted: false,
  canKeepBoth: true,
};

function shared(over: Partial<NonNullable<SharingView['shared']>> = {}, rest: Partial<SharingView> = {}): SharingView {
  return {
    signedIn: true,
    shared: {
      id: '8d1e0000-0000-4000-8000-000000000001',
      name: 'Lobstack Eng',
      team: { id: 't1', name: 'Lobstack', slug: 'lobstack' },
      role: 'member',
      lastSyncAt: new Date(Date.now() - 2 * 60_000).toISOString(),
      syncing: false,
      problem: null,
      waiting: 0,
      ...over,
    },
    suggestions: [],
    conflicts: [],
    items: {},
    needs: [],
    ...rest,
  };
}

function render(node: ReactNode, sharing: SharingView, extra: Record<string, unknown> = {}): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', sharing, ...extra });
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{node}</RuntimeProvider>);
}

describe('the suggestion banner', () => {
  it('puts a loosening change to the person, with the words from the spec', () => {
    const html = render(<SharedBanner />, shared({}, { suggestions: [suggestion] }));
    expect(html).toContain('Maaz set Coder to Never ask.');
    expect(html).toContain('Apply here</button>');
    expect(html).toContain('Keep asking</button>');
  });

  it('says a conflict is waiting, and nothing when there is nothing to say', () => {
    const html = render(<SharedBanner />, shared({}, { conflicts: [conflict] }));
    expect(html).toContain('Maaz changed Scribe 5 minutes ago.');
    expect(html).toContain('Your change to Scribe has not been sent.');
    expect(html).toContain('Choose…</button>');
    expect(render(<SharedBanner />, shared())).toBe('');
    expect(render(<SharedBanner />, EMPTY_SHARING)).toBe('');
  });

  it('points at Settings when there are more than three', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...suggestion, id: `s${i}` }));
    expect(render(<SharedBanner />, shared({}, { suggestions: many }))).toContain('2 more changes waiting in Settings › Sharing.');
  });
});

describe('the conflict dialog', () => {
  it('offers keep theirs, keep mine and keep both', () => {
    const html = render(<ConflictDialog conflict={conflict} onClose={() => undefined} />, shared());
    expect(html).toContain('Scribe was changed in two places');
    expect(html).toContain('Keep theirs');
    expect(html).toContain('Keep mine');
    expect(html).toContain('Keep both');
    expect(html).toContain('Yours becomes “Scribe (mine)”');
  });

  it('leaves out keep both where two copies cannot exist', () => {
    const html = render(<ConflictDialog conflict={{ ...conflict, canKeepBoth: false }} onClose={() => undefined} />, shared());
    expect(html).not.toContain('Keep both');
  });
});

describe('the editor line', () => {
  const info = { itemId: 'shr_coder', kind: 'bot' as const, version: 7, editedBy: 'Maaz', editedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), waiting: false };

  it('reads "Shared · edited by Maaz 2 h ago · History"', () => {
    const html = render(<SharedLine kind="bot" localId="bot_1" name="Coder" />, shared({}, { items: { 'bot:bot_1': info } }));
    expect(html).toContain('Shared · edited by Maaz 2 h ago');
    expect(html).toContain('History</button>');
    expect(render(<SharedLine kind="bot" localId="bot_2" name="Other" />, shared({}, { items: { 'bot:bot_1': info } }))).toBe('');
  });

  it('says when a change here has not been sent', () => {
    expect(sharedLine({ ...info, waiting: true })).toBe('Shared · changed here, not sent yet');
    expect(sharedLine({ ...info, waiting: true, version: 0 })).toBe('Shared · new here, not sent yet');
  });
});

describe('Settings › Sharing', () => {
  it('explains that sharing needs Log In with Lobstack', () => {
    const html = render(<SharedSection />, EMPTY_SHARING);
    expect(html).toContain('Sharing needs Log In with Lobstack');
    expect(html).toContain('conversations stay on each computer');
  });

  it('offers Share this workspace… when signed in and not shared', () => {
    const html = render(<SharedSection />, { ...EMPTY_SHARING, signedIn: true });
    expect(html).toContain('Share this workspace…</button>');
    expect(html).toContain('stay on this computer');
  });

  it('shows the team, what is missing here, and Leave; Stop sharing only for an owner or admin', () => {
    const member = render(<SharedSection />, shared({}, { needs: ['3 bots need GitHub: connect yours'] }));
    expect(member).toContain('Shared with Lobstack');
    expect(member).toContain('you are a member');
    expect(member).toContain('3 bots need GitHub: connect yours');
    expect(member).toContain('A teammate’s change can never make an agent on this computer ask you less');
    expect(member).toContain('>Leave</button>');
    expect(member).not.toContain('Stop sharing</button>');
    expect(member).toContain('everyone keeps a copy');

    const owner = render(<SharedSection />, shared({ role: 'owner' }));
    expect(owner).toContain('Stop sharing</button>');
    expect(owner).toContain('you are the owner');
  });

  it('says offline plainly, and counts what is waiting', () => {
    expect(render(<SharedSection />, shared({ problem: 'Offline. Changes made here are kept and sent when lobstack.ai can be reached.' }))).toContain(
      'Offline. Changes made here are kept',
    );
    expect(render(<SharedSection />, shared({ waiting: 2 }))).toContain('2 changes here not sent yet');
  });
});

describe('share this workspace', () => {
  it('says what is shared and what stays, and asks for sign-in first', () => {
    const html = render(<ShareDialog onClose={() => undefined} />, EMPTY_SHARING, {
      workspace: { name: 'Engineering' },
    });
    expect(html).toContain('Share this workspace');
    expect(html).toContain('Your sign-ins and connector tokens');
    expect(html).toContain('Conversations and what agents remember');
    expect(html).toContain('Routines, which arrive switched off on other computers');
    expect(html).toContain('Sharing needs Log In with Lobstack');
  });
});

describe('the switcher', () => {
  const ws = (over: Partial<WorkspaceSummary>): WorkspaceSummary => ({
    id: 'a',
    name: 'Engineering',
    active: true,
    bots: 3,
    pendingApprovals: 0,
    activeRuns: 0,
    createdAt: '2026-09-29T12:00:00.000Z',
    ...over,
  });

  it('badges a shared workspace with its team', () => {
    const html = render(<WorkspaceSwitcher />, EMPTY_SHARING, {
      workspaces: [ws({ shared: { team: 'Lobstack Eng', role: 'member' } })],
      activeWorkspaceId: 'a',
    });
    expect(html).toContain('Shared · Lobstack Eng');
    expect(render(<WorkspaceSwitcher />, EMPTY_SHARING, { workspaces: [ws({})], activeWorkspaceId: 'a' })).not.toContain('Shared ·');
  });
});

describe('small pieces', () => {
  it('reads email addresses however they were typed', () => {
    expect(parseEmails('Maaz@Lobstack.ai, dana@lobstack.ai\nmaaz@lobstack.ai nope')).toEqual({
      emails: ['maaz@lobstack.ai', 'dana@lobstack.ai'],
      bad: ['nope'],
    });
  });

  it('says how long ago in a few characters', () => {
    const now = Date.parse('2026-09-30T12:00:00Z');
    expect(sharedAgo('2026-09-30T11:59:30Z', now)).toBe('just now');
    expect(sharedAgo('2026-09-30T11:55:00Z', now)).toBe('5 min ago');
    expect(sharedAgo('2026-09-30T10:00:00Z', now)).toBe('2 h ago');
  });
});
