import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WorkspaceSummary } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';

/**
 * Rendered, not mounted, like the rest of this package's component tests.
 * What matters here is what the closed switcher is willing to say without
 * being opened -- because that is all most people will ever see of it.
 */
function render(workspaces: WorkspaceSummary[], activeWorkspaceId: string): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', workspaces, activeWorkspaceId });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <WorkspaceSwitcher />
    </RuntimeProvider>,
  );
}

function workspace(patch: Partial<WorkspaceSummary> = {}): WorkspaceSummary {
  return {
    id: 'lobstack',
    name: 'Lobstack LLC',
    active: true,
    bots: 3,
    pendingApprovals: 0,
    activeRuns: 0,
    createdAt: new Date().toISOString(),
    ...patch,
  };
}

describe('the workspace switcher', () => {
  it('renders nothing before the first bootstrap', () => {
    expect(render([], '')).toBe('');
  });

  it('names the workspace you are in', () => {
    const html = render([workspace()], 'lobstack');
    expect(html).toContain('Lobstack LLC');
  });

  /*
   * The whole reason this control carries a number. Every workspace runs, so
   * an approval can appear in one nobody is looking at; a switcher that only
   * described the current workspace would make that invisible until the user
   * happened to switch.
   */
  it('counts what is waiting in the workspaces you are not in', () => {
    const html = render(
      [
        workspace(),
        workspace({ id: 'marketing', name: 'Marketing', active: false, pendingApprovals: 2 }),
      ],
      'lobstack',
    );
    expect(html).toContain('>2<');
    expect(html).toContain('waiting on you in another workspace');
  });

  it('does not count the workspace you are already looking at', () => {
    const html = render([workspace({ pendingApprovals: 4 })], 'lobstack');
    // Four approvals here are already on the bot rows below; repeating them on
    // the switcher would send the user looking for a workspace to switch to.
    expect(html).not.toContain('waiting on you in another workspace');
  });
});
