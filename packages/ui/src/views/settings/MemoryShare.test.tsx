import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import type { NexShareView } from '@harness/core';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { nexShareFixture, nexShareView } from '../../client/fixtures/nexShare.js';
import { MemorySection } from './MemorySection.js';
import { MemoryShareCard, shortDuration, SHARE_HOW, NEVER_SHARED_ITEMS, SHARED_ITEMS, SHARE_FOOT, SHARE_LINE, SHARE_TITLE, waitingLine } from './MemoryShare.js';

/*
 * Settings › Memory › Help make Lobstack cheaper (approved design,
 * 2026-12-15). Off by default, says what is and is never shared, and lists
 * exactly what went, with Stop and delete under it.
 */

async function booted() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  return { store, actions, transport };
}

async function render(node: ReactNode): Promise<string> {
  const runtime = await booted();
  return renderToStaticMarkup(<RuntimeProvider runtime={runtime}>{node}</RuntimeProvider>);
}

const noop = (): void => undefined;
const noDelete = async (): Promise<boolean> => true;
const unescape = (html: string): string => html.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

const OFF: NexShareView = { on: false, signedIn: true, waiting: 0, shared: [], lastSentAt: null, nextSendAt: null };
const ON = nexShareView({ ...nexShareFixture(), on: true, waiting: 2, shared: [] }, true);

describe('the card', () => {
  it('is off by default, with the design’s words', async () => {
    const { actions } = await booted();
    const v = await actions.ask('nexShare.get', {});
    expect(v?.on).toBe(false);
    const html = unescape(await render(<MemoryShareCard view={v!} onToggle={noop} onDelete={noDelete} />));
    expect(html).toContain(SHARE_TITLE);
    expect(html).toContain(SHARE_LINE);
    for (const item of [...SHARED_ITEMS, ...NEVER_SHARED_ITEMS]) expect(html).toContain(item);
    expect(html).toContain('>Shared</h4>');
    expect(html).toContain('>Never shared</h4>');
    expect(html).toContain(SHARE_FOOT);
    expect(html).toContain('Only runs on Lobstack count, never Claude, Codex or Copilot.');
    expect(html).toContain('See what was shared');
    expect(html).toContain(SHARE_HOW);
    expect(SHARE_HOW).toContain('because Lobstack bills these runs, it could match them to you');
    expect(SHARE_HOW).toContain('adds two things: what kind of job each run was, and whether you approved it');
    expect(html).not.toMatch(/can.t be (tied|matched|linked)|cannot be (tied|matched|linked)/);
    expect(html).toMatch(/role="switch" aria-checked="false"/);
  });

  it('Settings › Memory still renders with the card mounted under it', async () => {
    const html = await render(<MemorySection />);
    // The section mounts the group; the group asks the daemon, so the static render holds the section's own parts.
    expect(html).toContain('id="sx-title">Memory</h2>');
  });

  it('only the owner can change it', async () => {
    const html = await render(<MemoryShareCard view={OFF} canChange={false} onToggle={noop} onDelete={noDelete} />);
    expect(html).toMatch(/role="switch" aria-checked="false"[^>]*disabled=""/);
  });

  it('says a run’s time short', () => {
    expect(shortDuration(400)).toBe('0s');
    expect(shortDuration(18_000)).toBe('18s');
    expect(shortDuration(182_000)).toBe('3m');
    expect(shortDuration(3_900_000)).toBe('1h 5m');
    expect(shortDuration(7_200_000)).toBe('2h');
  });

  it('says what is waiting and when it goes', () => {
    const now = Date.parse('2026-12-15T10:00:00Z');
    expect(waitingLine(OFF)).toBeNull();
    expect(waitingLine({ on: true, signedIn: false, waiting: 2, nextSendAt: null })).toMatch(/^Log in to Lobstack/);
    expect(waitingLine({ on: true, signedIn: true, waiting: 0, nextSendAt: null })).toMatch(/^Nothing counted yet/);
    expect(waitingLine({ on: true, signedIn: true, waiting: 5, nextSendAt: '2026-12-19T10:00:00Z' }, now)).toBe('5 runs counted, sent as weekly totals in about 4 days.');
    expect(waitingLine({ on: true, signedIn: true, waiting: 1, nextSendAt: '2026-12-15T09:00:00Z' }, now)).toBe('1 run counted, sent as weekly totals next.');
  });
});

describe('see what was shared', () => {
  const shared = nexShareView({ on: true, waiting: 0, shared: [] }, true);

  it('says so when nothing went', async () => {
    const html = await render(<MemoryShareCard view={shared} open onToggle={noop} onDelete={noDelete} />);
    expect(html).toContain('Nothing has been shared from this computer.');
    expect(html).not.toContain('Stop and delete what was shared');
  });

  it('lists every weekly total that went, every field in words, and offers Stop and delete', async () => {
    const full = { ...ON, shared: [...demoRows()].reverse() };
    const html = unescape(await render(<MemoryShareCard view={full} open onToggle={noop} onDelete={noDelete} />));
    expect(html).toContain('Hide what was shared');
    for (const h of ['Week of', 'Kind of job', 'Model', 'Outcome', 'Runs', 'Cost', 'Tokens', 'Time']) expect(html).toContain(`>${h}</th>`);
    expect(html).toMatch(/<td>[A-Z][a-z]{2} \d+<\/td>/);
    expect(html).toContain('Spreadsheet');
    expect(html).toContain('claude-sonnet-5');
    expect(html).toContain('Other model');
    expect(html).toContain('$0.05–0.1');
    expect(html).toContain('>$0.05</td>');
    expect(html).toContain('5k–20k');
    expect(html).toContain('50s–3m');
    expect(html).toContain('Undone');
    expect((html.match(/<tr>/g) ?? []).length).toBe(full.shared.length + 1);
    expect(html).toContain('Stop and delete what was shared');
    expect(html).toContain('A kind with fewer than 5 runs that week went in as Other. Each week went under a new random');
  });

  it('asks before it deletes', async () => {
    const v = { ...ON, shared: demoRows() };
    const html = await render(<MemoryShareCard view={v} open confirming onToggle={noop} onDelete={noDelete} />);
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('ask Lobstack to delete every row this computer shared');
    expect(html).toContain('Stop and delete');
  });
});

function demoRows() {
  // The demo's six rows, through the same allow-list the daemon uses.
  const prev = globalThis.location;
  Object.defineProperty(globalThis, 'location', { value: { search: '?nexShare=on' }, configurable: true });
  try {
    return nexShareFixture().shared;
  } finally {
    Object.defineProperty(globalThis, 'location', { value: prev, configurable: true });
  }
}
