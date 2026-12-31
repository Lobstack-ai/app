import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BrowserHelpRequest } from '@harness/core';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { BROWSING_BOT, LIVE_RUN, REPLAY_RUN } from '../../client/fixtures/canvas-browser.js';
import { RunCard } from '../RunCard.js';
import { BrowserTab } from './BrowserTab.js';
import { RunFilmstrip } from './RunFilmstrip.js';
import { BrowserHelpChip, HelpRequests, hearHelp, type HelpDeps } from './HelpRequests.js';
import { browserHelp, timeLeft } from './browserHelp.js';
import { shotsOf } from './browserSteps.js';
import { OpenedRuns, isBrowserStep, shouldOpenBrowser } from './browserAutoOpen.js';
import { canvasState } from '../../lib/canvasState.js';

async function setup() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const wrap = (el: JSX.Element): string =>
    renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
  return { store, transport, wrap };
}

const request = (over: Partial<BrowserHelpRequest> = {}): BrowserHelpRequest => ({
  botId: BROWSING_BOT,
  runId: 'run_a',
  threadId: 'th_a',
  reason: 'The bank wants the code it texted you.',
  at: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 9 * 60_000 + 30_000).toISOString(),
  ...over,
});

afterEach(() => browserHelp.clear());

describe('a bot’s browser tab', () => {
  it('shows the bot’s name, the page controls and an empty step strip before anything happens', async () => {
    const { wrap } = await setup();
    const html = wrap(<BrowserTab botId={BROWSING_BOT} />);
    expect(html).toContain('Ledger’s browser');
    for (const label of ['Back', 'Forward', 'Reload']) expect(html).toMatch(new RegExp(`aria-label="${label}"[^>]*aria-disabled="true"`));
    expect(html).toMatch(/<input[^>]*readonly=""[^>]*aria-label="Address"/);
    expect(html).toContain('Steps show here as Ledger works.');
    expect(html).toContain('Waiting for the first picture');
    // Nobody is asking, so there is no request on the page.
    expect(html).not.toContain('needs you');
  });
});

describe('a request for help, in the window', () => {
  const deps = (narrow: boolean) => {
    const opened: string[] = [];
    const toasts: string[] = [];
    const d: HelpDeps = { open: (b) => opened.push(b), narrow: () => narrow, toast: (m) => toasts.push(m), nameOf: () => 'Ledger' };
    return { d, opened, toasts };
  };

  it('opens the bot’s browser on it, and says so in a toast only where the canvas is a sheet', () => {
    const wide = deps(false);
    expect(hearHelp(request(), wide.d)).toBe(true);
    expect(wide.opened).toEqual([BROWSING_BOT]);
    expect(wide.toasts).toEqual([]);

    browserHelp.clear();
    const narrow = deps(true);
    hearHelp(request(), narrow.d);
    expect(narrow.toasts).toEqual(['Ledger needs you in its browser.']);
  });

  it('shows a human check with Continue as the one primary action, and Skip instead of Not now', async () => {
    const { wrap } = await setup();
    browserHelp.put(
      request({
        kind: 'human_check',
        host: 'clutch.co',
        url: 'https://clutch.co/profile/x',
        reason: 'clutch.co wants to see a person. Do the check in the browser, and it carries on by itself.',
      }),
    );
    const html = wrap(<BrowserTab botId={BROWSING_BOT} />);
    expect(html).toContain('Ledger needs a human check');
    expect(html).toContain('clutch.co wants to see a person. Do the check in the browser, and it carries on by itself.');
    expect(html).toContain('Skip');
    expect(html).not.toContain('Not Now');
    expect(html).toMatch(/btn--primary"[^>]*>Continue</);
    expect(html).toContain('never answers these itself');
    // No window opened by itself, so the card never points at one.
    expect(html).not.toContain('window that opened');
    expect(html).toContain('Press Take over to do it yourself');
  });

  it('hears a request once, though the list on start repeats the event', () => {
    const { d, opened } = deps(false);
    const r = request();
    expect(hearHelp(r, d)).toBe(true);
    expect(hearHelp(r, d)).toBe(false);
    expect(opened).toHaveLength(1);
  });

  it('shows the request on the page with Take over first, then clears it when it ends', async () => {
    const { wrap } = await setup();
    const r = request();
    browserHelp.put(r);
    let html = wrap(<BrowserTab botId={BROWSING_BOT} />);
    expect(html).toContain('Ledger needs you');
    expect(html).toContain('The bank wants the code it texted you.');
    expect(html).toContain('Not Now');
    expect(html).toMatch(/btn--primary[^"]*"[^>]*>.*?Take over/);
    expect(html).toContain('Waiting · 10 min left');
    // One primary action: the bar's own Take over steps down while the request offers it.
    expect(html).not.toMatch(/btab__take btn--primary/);
    expect(wrap(<BrowserHelpChip botId={BROWSING_BOT} />)).toContain('Needs you');

    // A late "ended" for an older request from the same bot leaves this one alone.
    browserHelp.end(BROWSING_BOT, 'run_older');
    expect(browserHelp.get(BROWSING_BOT)).not.toBeNull();

    browserHelp.end(BROWSING_BOT, r.runId);
    html = wrap(<BrowserTab botId={BROWSING_BOT} />);
    expect(html).not.toContain('needs you');
    expect(wrap(<BrowserHelpChip botId={BROWSING_BOT} />)).toBe('');
  });

  it('lets a lapsed request go, and never takes one that has already lapsed', () => {
    const r = request({ expiresAt: new Date(Date.now() + 1_000).toISOString() });
    browserHelp.put(r);
    browserHelp.expire(Date.now() + 2_000);
    expect(browserHelp.get(BROWSING_BOT)).toBeNull();
    expect(browserHelp.put(request({ expiresAt: new Date(Date.now() - 1).toISOString() }))).toBe(false);
  });

  it('counts down in plain words', () => {
    const now = Date.parse('2026-10-02T12:00:00Z');
    expect(timeLeft('2026-10-02T12:09:00Z', now)).toBe('9 min left');
    expect(timeLeft('2026-10-02T12:00:40Z', now)).toBe('under a minute left');
    expect(timeLeft('2026-10-02T13:30:00Z', now)).toBe('1 hr 30 min left');
    expect(timeLeft('2026-10-02T11:59:00Z', now)).toBe('no longer waiting');
  });
});

describe('the fixtures', () => {
  it('answer for a bot browsing: the help list, and the browser’s inputs only once the person has it', async () => {
    const { transport } = await setup();
    expect(await transport.request('browser.helpRequests', {})).toEqual([]);
    expect(await transport.request('browser.input', { botId: BROWSING_BOT, event: { kind: 'type', text: '1' } })).toEqual({ ok: false });
    await transport.request('browser.control', { botId: BROWSING_BOT, action: 'takeover' });
    expect(await transport.request('browser.input', { botId: BROWSING_BOT, event: { kind: 'type', text: '1' } })).toEqual({ ok: true });
    await transport.request('browser.control', { botId: BROWSING_BOT, action: 'handback' });
    expect(await transport.request('browser.declineHelp', { botId: BROWSING_BOT })).toEqual({ ok: true });
  });
});

describe('replaying a finished run', () => {
  it('has six pictures from the fixture run, labelled as a person would say them', async () => {
    const { transport } = await setup();
    const d = await transport.request('run.get', { runId: REPLAY_RUN });
    expect(shotsOf(d.steps, d.toolCalls).map((s) => s.label)).toEqual([
      'Opened dashboard.paylane.example',
      'Clicked “Payouts”',
      'Typed “Sep 29” into Date',
      'Chose “Settled”',
      'Clicked “Filter”',
      'Clicked “Export CSV”',
    ]);
  });

  it('offers Replay the browser on a finished run that kept pictures, and Watch on a live one', async () => {
    const { store, transport, wrap } = await setup();
    const done = await transport.request('run.get', { runId: REPLAY_RUN });
    const live = await transport.request('run.get', { runId: LIVE_RUN });
    store.putRunDetail(done);
    store.putRunDetail(live);
    const finished = wrap(<RunCard run={done.run} />);
    expect(finished).toContain('Replay the browser');
    expect(finished).not.toContain('Watch the browser');
    const going = wrap(<RunCard run={live.run} />);
    expect(going).toContain('Watch the browser');
    expect(going).not.toContain('Replay the browser');
    // A finished run that never browsed offers neither.
    store.putRunDetail({ ...done, steps: done.steps.map((s) => ({ ...s, screenshotSha: null })) });
    expect(wrap(<RunCard run={done.run} />)).not.toContain('Replay the browser');
  });

  it('says it is loading before the run arrives', async () => {
    const { wrap } = await setup();
    expect(wrap(<RunFilmstrip runId={REPLAY_RUN} />)).toContain('Loading the run…');
  });
});

/* Mounted once in App.tsx; rendering it draws nothing. */
describe('the listener', () => {
  it('renders nothing of its own', async () => {
    const { wrap } = await setup();
    expect(wrap(<HelpRequests />)).toBe('');
  });
});

describe('the canvas opens on an agent that starts browsing', () => {
  it('once per run, for a live run on screen, and only where the canvas is a pane or already open', () => {
    expect(shouldOpenBrowser({ seen: false, onScreen: true, open: false, wide: true })).toBe(true);
    expect(shouldOpenBrowser({ seen: false, onScreen: true, open: true, wide: false })).toBe(true);
    // A sheet over the conversation on a phone: the run's Watch the browser is the way in.
    expect(shouldOpenBrowser({ seen: false, onScreen: true, open: false, wide: false })).toBe(false);
    // Already had its turn, or the person closed the tab: never again for this run.
    expect(shouldOpenBrowser({ seen: true, onScreen: true, open: true, wide: true })).toBe(false);
    expect(shouldOpenBrowser({ seen: false, onScreen: false, open: true, wide: true })).toBe(false);
  });

  it('counts the browser tools, not the sign-in note or anything else', () => {
    expect(isBrowserStep('browser/browser_navigate')).toBe(true);
    expect(isBrowserStep('browser/browser_click')).toBe(true);
    expect(isBrowserStep('browser/browser_signin_required')).toBe(false);
    expect(isBrowserStep('browser/web_search')).toBe(false);
    expect(isBrowserStep('files/read')).toBe(false);
  });

  it('remembers a bounded number of runs', () => {
    const runs = new OpenedRuns(2);
    runs.add('a');
    runs.add('b');
    runs.add('b');
    expect(runs.has('a')).toBe(true);
    runs.add('c');
    expect(runs.has('a')).toBe(false);
    expect(runs.has('c')).toBe(true);
  });

  it('puts the browser in front of a closed canvas without the keyboard, and behind a tab the person is reading', () => {
    canvasState.close();
    canvasState.watchBrowser(BROWSING_BOT);
    let snap = canvasState.getSnapshot();
    expect(snap.active).toBe(`browser:${BROWSING_BOT}`);
    expect(snap.focus).toBe(false);
    expect(snap.hidden).toBe(false);

    canvasState.openRun(REPLAY_RUN);
    canvasState.watchBrowser('bot_other');
    snap = canvasState.getSnapshot();
    expect(snap.active).toBe(`run:${REPLAY_RUN}`);
    expect(snap.unseen).toContain('browser:bot_other');
    canvasState.close();
  });
});
