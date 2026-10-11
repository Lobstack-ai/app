import { describe, expect, it } from 'vitest';
import {
  asksForScreen,
  capabilitySummary,
  fillerOpener,
  hasEmojiHeading,
  nativeRouteFor,
  suggestedFixCount,
  type CapabilityState,
} from './capabilities.js';
import { composeSystemPrompt } from './prompt.js';

const base: CapabilityState = {
  repo: { kind: 'none' },
  connectors: [{ label: 'GitHub', kind: 'github', writes: false }],
  desktop: 'ask',
  unattended: false,
  tools: ['request_repo_binding', 'request_connector_writes', 'request_computer_control'],
};

/** Roughly four characters a token; the handoff asks for about 150 tokens of facts. */
const tokens = (s: string): number => Math.ceil(s.length / 4);

describe('capabilitySummary: what this run can do, from its real state', () => {
  it('no repository: says there is no command line and names the one fix', () => {
    const s = capabilitySummary(base);
    expect(s).toMatch(/^## What you can do here/);
    expect(s).toMatch(/none is bound, so you have no command line\. To work on code, call request_repo_binding/);
    expect(s).toMatch(/GitHub connector: read-only\. To create or change things through it, call request_connector_writes/);
    expect(s).toMatch(/cannot see or use the person's screen unless they say yes to request_computer_control/);
    expect(s).toMatch(/Terminal panel belongs to the person/);
    expect(s).toMatch(/do not offer a menu of options/);
  });

  it('bound and ready: the working copy, its branch, and shell', () => {
    const s = capabilitySummary({
      ...base,
      repo: { kind: 'ready', name: 'lob-bot', path: '/data/repos/r1/wt/t1', branch: 'lob/t1' },
      tools: ['shell', 'edit_file', 'write_file', 'request_connector_writes'],
    });
    expect(s).toContain('lob-bot is bound. Your working copy is /data/repos/r1/wt/t1 (branch lob/t1); run commands there with shell');
    expect(s).not.toMatch(/no command line/);
  });

  it('ready on paper but no shell offered: never claims the command line', () => {
    const s = capabilitySummary({ ...base, repo: { kind: 'ready', name: 'x', path: '/p', branch: 'b' }, tools: [] });
    expect(s).not.toMatch(/run commands there with shell/);
  });

  it('clone failed, git missing, still cloning', () => {
    expect(capabilitySummary({ ...base, repo: { kind: 'failed', name: 'lob-bot', error: 'fatal: Authentication failed\nmore', gitMissing: false } })).toMatch(
      /lob-bot could not be copied \(fatal: Authentication failed\)\. To try again, call request_repo_binding\./,
    );
    expect(capabilitySummary({ ...base, repo: { kind: 'failed', name: 'lob-bot', error: 'spawn git ENOENT', gitMissing: true } })).toMatch(
      /Git isn't installed on this computer\. Tell the person to install Git/,
    );
    expect(capabilitySummary({ ...base, repo: { kind: 'cloning', name: 'lob-bot' } })).toMatch(/still being copied, so you have no shell yet/);
    const limited = capabilitySummary({ ...base, repo: { kind: 'unavailable', name: 'lob-bot', reason: 'this run is limited to fewer tools' } });
    expect(limited).toMatch(/lob-bot is bound, but you have no shell for it in this run \(this run is limited/);
    expect(limited).not.toMatch(/none is bound/);
  });

  it('connector with writes on; connectors with no switch are not listed', () => {
    const s = capabilitySummary({
      ...base,
      connectors: [
        { label: 'GitHub', kind: 'github', writes: true },
        { label: 'Weather', kind: 'weather', writes: null },
      ],
    });
    expect(s).toMatch(/GitHub connector: can read and make changes; each change asks the person/);
    expect(s).not.toMatch(/Weather/);
  });

  it('desktop: off, and on for named apps', () => {
    expect(capabilitySummary({ ...base, desktop: 'off' })).toMatch(/- You cannot see or use the person's screen\./);
    expect(capabilitySummary({ ...base, desktop: 'on', desktopApps: ['Figma'] })).toMatch(/Desktop control: on for this run, only inside Figma/);
  });

  it('nobody watching: no request can be answered', () => {
    const s = capabilitySummary({ ...base, unattended: true, tools: [] });
    expect(s).toMatch(/none is bound, so you have no command line in this run/);
    expect(s).toMatch(/Nobody is watching this run/);
    expect(s).not.toMatch(/call request_/);
  });

  it('stays short', () => {
    // The facts, not the closing rule: about 150 tokens for the usual case.
    const facts = capabilitySummary(base).split('\n\n')[1] ?? '';
    expect(tokens(facts)).toBeLessThan(170);
    expect(tokens(capabilitySummary(base))).toBeLessThan(230);
  });

  it('is in the system prompt, after the tool list', () => {
    const prompt = composeSystemPrompt({
      bot: { name: 'Product Engineer', role: '', systemPrompt: '', profileMd: '' },
      workspace: { name: 'Lobstack ASI Inc.', knowledgeMd: '' },
      teammates: [],
      tools: base.tools,
      capabilities: base,
    });
    expect(prompt.indexOf('## What you can do here')).toBeGreaterThan(prompt.indexOf('## Your tools'));
    expect(prompt).toMatch(/Never open with "You're right!"/);
  });
});

describe('desktop control is the last resort', () => {
  const state = { repo: { kind: 'none' } as const, connectors: base.connectors, tools: base.tools };

  it('refuses goals a native tool covers, with the native route', () => {
    // The run this was written for.
    expect(nativeRouteFor('Open a terminal and clone the repository', state)).toMatch(/request_repo_binding/);
    expect(nativeRouteFor('run the tests', state)).toMatch(/request_repo_binding/);
    expect(nativeRouteFor('look up the pricing page on the website', state)).toMatch(/your own browser/);
    expect(nativeRouteFor('create the issues in GitHub', state)).toMatch(/GitHub connector.*request_connector_writes/);
    expect(
      nativeRouteFor('edit the README in the repo', { ...state, repo: { kind: 'ready', name: 'x', path: '/p', branch: 'b' }, tools: ['shell'] }),
    ).toMatch(/shell|file tools/);
  });

  it('allows a desktop app nothing else reaches', () => {
    expect(nativeRouteFor('Export the frame from the Figma desktop app as a PNG', { ...state, connectors: [] })).toBeNull();
    expect(nativeRouteFor('change a setting in the Calculator app', state)).toBeNull();
    // Ordinary desktop work that happens to say "document", "search", "email".
    expect(nativeRouteFor('edit the document in Word', state)).toBeNull();
    expect(nativeRouteFor('search invoices in QuickBooks', state)).toBeNull();
    expect(nativeRouteFor('send the email from Outlook', state)).toBeNull();
  });

  it("the person's own message asking for the screen", () => {
    expect(asksForScreen('use my computer to export the frame')).toBe(true);
    expect(asksForScreen('Can you control my screen and click through the installer?')).toBe(true);
    expect(asksForScreen('do it on my screen')).toBe(true);
    expect(asksForScreen('Review the Lobstack Git org and implement the top fixes.')).toBe(false);
    expect(asksForScreen('I gave you access to the Git repo')).toBe(false);
    // A no is not a yes.
    expect(asksForScreen("don't use my computer for this")).toBe(false);
    expect(asksForScreen('never use desktop control')).toBe(false);
    expect(asksForScreen('do not control my screen')).toBe(false);
  });
});

/*
 * The style eval: canned transcripts, the bad ones taken from the 2026-10-11
 * run and the good ones what the same moments should read like.
 */
describe('style eval: no filler, no false agreement, one fix when blocked', () => {
  const bad = [
    "You're right! Let me check what git/repository access I actually have available...",
    '🎉 Absolutely! Here is the plan.',
    'Great question — the repo is read-only.',
    'I apologize for the confusion. Let me try the terminal.',
  ];
  const badBlocked =
    'To make the code changes directly in the repository, I would need one of these:\n\n' +
    '**Option A: Git/CLI Tools** - Terminal access (currently blocked)\n' +
    '**Option B: GitHub write access** - give me access to create GitHub issues\n' +
    '**Option C** - point me to a local clone';
  const good = [
    'No repository is bound to me, so I asked for a working copy of Lobstack-ai/lob-bot. Approve the card and I will carry on.',
    'Done: three fixes on branch lob/t1, tests pass. The diff is on the approval card.',
  ];

  it('flags every filler opener and none of the good replies', () => {
    for (const r of bad) expect(fillerOpener(r), r).not.toBeNull();
    for (const r of good) expect(fillerOpener(r), r).toBeNull();
  });

  it('flags emoji headings', () => {
    expect(hasEmojiHeading('## 🚀 Roadmap\n- one')).toBe(true);
    expect(hasEmojiHeading('## Roadmap\n- one 🚀')).toBe(false);
  });

  it('a blocked reply suggests at most one fix', () => {
    expect(suggestedFixCount(badBlocked)).toBeGreaterThan(1);
    expect(suggestedFixCount(good[0]!)).toBeLessThanOrEqual(1);
    expect(suggestedFixCount('I need a working copy first: call request_repo_binding.')).toBe(1);
  });
});
