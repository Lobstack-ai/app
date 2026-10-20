import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyApprovalPolicy, TOOL_IMAGES, type Approval, type PermissionAsk } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore } from '@harness/store';
import { read as readBlob } from '../attachments.js';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Orchestrator } from '../orchestrator.js';
import { dispatch, type RpcDeps } from '../rpc.js';
import { memoryVault } from '../vault.js';
import {
  appleString,
  driverForPlatform,
  insetBounds,
  macDriver,
  parseBounds,
  macKeyScript,
  macTypeScript,
  parseKeys,
  psString,
  sendKeysEscape,
  winClickScript,
  winKeys,
  windowsDriver,
  type DesktopDriver,
} from './driver.js';
import { DesktopService } from './service.js';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'desk-'));
  dirs.push(d);
  return d;
};

/** A desktop that records what was done to it. */
function fakeDriver(front: { app: string; title: string; bounds?: { x: number; y: number; width: number; height: number } | null } = { app: 'Notes', title: 'Groceries' }) {
  const did: string[] = [];
  const state = { front };
  const driver: DesktopDriver = {
    platform: 'darwin',
    front: async () => state.front,
    screenshot: async () => ({ jpeg: Buffer.from(`ffd8-${did.length}`), width: 1440, height: 900 }),
    click: async (x, y, b, d) => void did.push(`click ${x},${y} ${b}${d ? ' double' : ''}`),
    type: async (t) => void did.push(`type ${t}`),
    key: async (k) => void did.push(`key ${k}`),
    scroll: async (dy) => void did.push(`scroll ${dy}`),
    openApp: async (a) => {
      did.push(`open ${a}`);
      state.front = { app: a, title: '' };
    },
  };
  return { driver, did, state };
}

describe('the drivers build their scripts from data, never from raw text', () => {
  it('cancels an in-flight native command', async () => {
    let signal: AbortSignal | undefined;
    let finish!: (value: string) => void;
    const driver = driverForPlatform('win32', async (_file, _args, _timeout, abortSignal) => {
      signal = abortSignal;
      return new Promise<string>((resolve) => { finish = resolve; });
    })!;
    const command = driver.key('enter');
    driver.cancel?.();
    finish('');
    await command;
    expect(signal?.aborted).toBe(true);
  });

  it('keys', () => {
    expect(parseKeys('Cmd+Shift+T')).toEqual({ mods: ['cmd', 'shift'], key: 't' });
    expect(() => parseKeys('hyper+t')).toThrow(/Unknown modifier/);
    expect(() => parseKeys('cmd+printscreen')).toThrow(/Unknown key/);
    expect(macKeyScript('enter')).toBe('tell application "System Events" to key code 36');
    expect(macKeyScript('cmd+s')).toBe('tell application "System Events" to keystroke "s" using {command down}');
    expect(winKeys('ctrl+shift+s')).toBe('^+s');
    expect(winKeys('escape')).toBe('{ESC}');
  });

  it('text: quotes, backslashes and SendKeys specials cannot break out', () => {
    expect(appleString('say "hi" \\ bye')).toBe('"say \\"hi\\" \\\\ bye"');
    expect(macTypeScript('a "b"\nc')).toBe('tell application "System Events"\nkeystroke "a \\"b\\""\nkey code 36\nkeystroke "c"\nend tell');
    expect(psString("it's")).toBe("'it''s'");
    expect(sendKeysEscape('50% off (today) {x} +1 ^~[y]')).toBe('50{%} off {(}today{)} {{}x{}} {+}1 {^}{~}{[}y{]}');
    expect(winClickScript(10.6, 20.2, 'left', false)).toContain('[LobU]::SetCursorPos(11, 20)');
  });

  it('an app name reaches `open -a` and Start-Process as one argument or one quoted string', async () => {
    const calls: Array<[string, string[]]> = [];
    const run = async (file: string, args: string[]) => (calls.push([file, args]), '');
    await macDriver(run).openApp('Notes; rm -rf ~');
    expect(calls[0]).toEqual(['open', ['-a', 'Notes; rm -rf ~']]);
    await windowsDriver(run).openApp("x'; Remove-Item C:\\ -Recurse; '");
    expect(calls[1]![1].at(-1)).toBe("Start-Process -FilePath 'x''; Remove-Item C:\\ -Recurse; '''");
  });
});

describe('the desktop service', () => {
  async function setup(opts: { labs?: boolean; apps?: string[]; front?: { app: string; title: string } } = {}) {
    const dir = tmp();
    const store = openStore({ file: ':memory:' });
    store.workspace.update({ labsDesktop: opts.labs ?? true, desktopApps: opts.apps ?? ['Notes'] });
    const events: Array<{ event: string; data: unknown }> = [];
    const fake = fakeDriver(opts.front);
    const interrupted: string[] = [];
    const svc = new DesktopService(store, { emit: (event: string, data: unknown) => void events.push({ event, data }) } as never, {
      driver: fake.driver,
      attachmentDir: dir,
      interrupt: async (runId) => void interrupted.push(runId),
    });
    // These tests are about what happens once the person said yes in a run.
    for (const runId of ['run_1', 'r', 'run_a', 'run_b', 'run_c']) svc.grant(runId, opts.apps ?? ['Notes']);
    return { store, svc, fake, events, interrupted, dir };
  }

  it('does nothing in a run the person has not said yes to', async () => {
    const t = await setup();
    const r = await t.svc.act({ kind: 'click', x: 1, y: 1 }, { runId: 'run_new', botId: 'b' });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/request_computer_control/);
    expect(t.fake.did).toEqual([]);
    // Their own message asking for the screen is that yes.
    expect((await t.svc.act({ kind: 'click', x: 1, y: 1 }, { runId: 'run_new', botId: 'b', askedInMessage: true })).ok).toBe(true);
  });

  it('a click outside the granted window is refused: the taskbar, the Start menu, other apps (2026-10-11)', async () => {
    const t = await setup();
    t.fake.state.front = { app: 'Notes', title: 'Groceries', bounds: { x: 100, y: 100, width: 800, height: 600 } } as never;
    const taskbar = await t.svc.act({ kind: 'click', x: 40, y: 1060 }, { runId: 'r', botId: 'b' });
    expect(taskbar.ok).toBe(false);
    expect(taskbar.text).toMatch(/outside the Notes window/);
    expect(t.fake.did).toEqual([]);
    expect(t.store.computerActions.list()[0]).toMatchObject({ outcome: 'refused' });
    expect((await t.svc.act({ kind: 'click', x: 500, y: 400 }, { runId: 'r', botId: 'b' })).ok).toBe(true);
    // Could not read where the window is: no click rather than a blind one.
    t.fake.state.front = { app: 'Notes', title: 'Groceries', bounds: null } as never;
    expect((await t.svc.act({ kind: 'click', x: 500, y: 400 }, { runId: 'r', botId: 'b' })).text).toMatch(/could not read where/);
  });

  it('Windows: the invisible resize border is not part of the window, so a maximized window does not reach the taskbar', () => {
    // A maximized 1920x1040 work area: GetWindowRect reports -8,-8 1936x1056.
    const b = insetBounds(parseBounds('-8,-8,1936,1056', 0, 0)!, { left: 8, right: 8, bottom: 8 });
    expect(b).toEqual({ x: 0, y: -8, width: 1920, height: 1048 });
    expect(b.y + b.height).toBeLessThanOrEqual(1040);
    // A monitor to the left: the screenshot starts at -1920, so bounds move by it.
    expect(parseBounds('-1900,100,800,600', -1920, 0)).toEqual({ x: 20, y: 100, width: 800, height: 600 });
    expect(parseBounds('garbage', 0, 0)).toBeNull();
  });

  it('only the apps the person said yes to in this run, and never Lobstack itself', async () => {
    const t = await setup({ apps: ['Notes', 'Calculator', 'Lobstack'] });
    t.svc.grant('run_x', ['Calculator']);
    const notes = await t.svc.act({ kind: 'type', text: 'hi' }, { runId: 'run_x', botId: 'b' });
    expect(notes.text).toMatch(/said yes to for this run/);
    t.fake.state.front = { app: 'Lobstack', title: 'Lobstack' };
    const own = await t.svc.act({ kind: 'type', text: 'rm -rf' }, { runId: 'r', botId: 'b', askedInMessage: true });
    expect(own.text).toMatch(/Lobstack itself/);
    expect(t.fake.did).toEqual([]);
    t.svc.released('run_x');
    expect(t.svc.grantFor('run_x')).toBeNull();
  });

  it('does nothing with Labs off', async () => {
    const t = await setup({ labs: false });
    expect(t.svc.available()).toBe(false);
    const r = await t.svc.act({ kind: 'click', x: 1, y: 1 }, { runId: 'run_1', botId: 'bot_1' });
    expect(r).toMatchObject({ ok: false });
    expect(r.text).toMatch(/Settings → Labs/);
    expect(t.fake.did).toEqual([]);
  });

  it('acts only in an allowed app, and writes every action down with the screen before and after', async () => {
    const t = await setup({ apps: ['notes.app'] });
    const r = await t.svc.act({ kind: 'click', x: 100, y: 200 }, { runId: 'run_1', botId: 'bot_1', approvalId: 'apr_1' });
    expect(r.ok).toBe(true);
    expect(t.fake.did).toEqual(['click 100,200 left']);
    const [row] = t.store.computerActions.list();
    expect(row).toMatchObject({ tool: 'click', app: 'Notes', outcome: 'done', approvalId: 'apr_1', runId: 'run_1' });
    expect(readBlob(t.dir, row!.beforeSha!)).toBeTruthy();
    expect(readBlob(t.dir, row!.afterSha!)).toBeTruthy();

    // Another app in front: refused, and written down as refused.
    t.fake.state.front = { app: 'Terminal', title: 'zsh' };
    const no = await t.svc.act({ kind: 'type', text: 'ls' }, { runId: 'run_1', botId: 'bot_1' });
    expect(no.text).toMatch(/Terminal.*not on the person's list/);
    expect(t.store.computerActions.list()[0]).toMatchObject({ outcome: 'refused', app: 'Terminal' });
    // Opening an app that is not on the list: refused before anything opens.
    expect((await t.svc.act({ kind: 'open_app', app: 'Terminal' }, { runId: 'run_1', botId: 'bot_1' })).ok).toBe(false);
    expect((await t.svc.act({ kind: 'open_app', app: 'Notes' }, { runId: 'run_1', botId: 'bot_1' })).ok).toBe(true);
    expect(t.fake.did.at(-1)).toBe('open Notes');
  });

  it('never types a card number, or into a sign-in or payment window, and never keeps the words typed', async () => {
    const t = await setup();
    const card = await t.svc.act({ kind: 'type', text: 'my card is 4242 4242 4242 4242' }, { runId: 'r', botId: 'b' });
    expect(card.ok).toBe(false);
    expect(card.text).toMatch(/card number/);
    t.fake.state.front = { app: 'Notes', title: 'Sign in to iCloud' };
    expect((await t.svc.act({ kind: 'type', text: 'hunter2' }, { runId: 'r', botId: 'b' })).text).toMatch(/sign-in or a payment/);
    expect(t.fake.did).toEqual([]);
    t.fake.state.front = { app: 'Notes', title: 'Groceries' };
    await t.svc.act({ kind: 'type', text: 'eggs, milk' }, { runId: 'r', botId: 'b' });
    expect(t.store.computerActions.list()[0]!.detail).toEqual({ kind: 'type', chars: 10 });
    expect(JSON.stringify(t.store.computerActions.list())).not.toContain('eggs');
  });

  it('a screenshot comes back as a picture for the model', async () => {
    const t = await setup();
    const r = await t.svc.act({ kind: 'screenshot' }, { runId: 'r', botId: 'b' });
    expect(r.text).toContain('1440 by 900');
    expect(r[TOOL_IMAGES]?.[0]?.mediaType).toBe('image/jpeg');
  });

  it.each(['focus', 'labs', 'allowlist', 'grant'])('rechecks %s after the pre-action capture', async (change) => {
    const t = await setup();
    const capture = t.fake.driver.screenshot;
    t.fake.driver.screenshot = async () => {
      if (change === 'focus') t.fake.state.front = { app: 'Terminal', title: 'zsh' };
      if (change === 'labs') t.store.workspace.update({ labsDesktop: false });
      if (change === 'allowlist') t.store.workspace.update({ desktopApps: [] });
      if (change === 'grant') t.svc.released('r');
      return capture();
    };
    const result = await t.svc.act({ kind: 'type', text: 'hello' }, { runId: 'r', botId: 'b' });
    expect(result.ok).toBe(false);
    expect(t.fake.did).toEqual([]);
    expect(t.store.computerActions.list()[0]).toMatchObject({ outcome: 'refused' });
  });

  it('reports capture failure instead of claiming to see the screen', async () => {
    const t = await setup();
    t.fake.driver.screenshot = async () => { throw new Error('Screen recording denied'); };
    const result = await t.svc.act({ kind: 'screenshot' }, { runId: 'r', botId: 'b' });
    expect(result.ok).toBe(false);
    expect(result.text).toContain('Screen recording denied');
    expect(t.store.computerActions.list()[0]).toMatchObject({ outcome: 'failed' });
  });

  it('does not send input when stopped during the pre-action capture, even after resume', async () => {
    const t = await setup();
    const capture = t.fake.driver.screenshot;
    t.fake.driver.screenshot = async () => {
      await t.svc.stop();
      t.svc.resume();
      return capture();
    };
    const result = await t.svc.act({ kind: 'click', x: 100, y: 200 }, { runId: 'r', botId: 'b' });
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/kill switch/);
    expect(t.fake.did).toEqual([]);
    expect(t.store.computerActions.list()[0]).toMatchObject({ outcome: 'refused' });
  });

  it('the kill switch stops every run using the computer, and refuses until the person resumes', async () => {
    const t = await setup();
    await t.svc.act({ kind: 'key', keys: 'cmd+s' }, { runId: 'run_a', botId: 'b' });
    await t.svc.act({ kind: 'key', keys: 'cmd+s' }, { runId: 'run_b', botId: 'b' });
    const started = Date.now();
    const out = await t.svc.stop();
    expect(Date.now() - started).toBeLessThan(200);
    expect(out.stopped).toBe(2);
    expect(t.interrupted.sort()).toEqual(['run_a', 'run_b']);
    expect(t.svc.available()).toBe(false);
    expect((await t.svc.act({ kind: 'key', keys: 'enter' }, { runId: 'run_c', botId: 'b' })).text).toMatch(/kill switch/);
    expect(t.events.some((e) => e.event === 'computer.state' && (e.data as { halted: boolean }).halted)).toBe(true);
    t.svc.resume();
    expect(t.svc.available()).toBe(true);
  });
});

describe('approvals for the computer', () => {
  const ask = (over: Partial<PermissionAsk> = {}): PermissionAsk => ({
    args: null,
    requestId: 'r',
    kind: 'computer',
    intention: 'Click',
    target: 'computer Notes',
    detail: '',
    readOnly: false,
    canRememberForSession: true,
    server: null,
    ...over,
  });

  it('always asks, even on "Never ask"; never unattended; a ten-minute app grant is the only standing yes', () => {
    expect(applyApprovalPolicy('auto', ask(), new Set(['computer Notes']), { unattended: false }).action).toBe('ask');
    expect(applyApprovalPolicy('auto', ask({ readOnly: true }), new Set(), { unattended: false }).action).toBe('ask');
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: true }).action).toBe('auto_deny');
    expect(applyApprovalPolicy('ask_always', ask(), new Set(), { unattended: false, computerGrant: true }).action).toBe('auto_approve');
    expect(applyApprovalPolicy('auto', ask(), new Set(), { unattended: true, computerGrant: true }).action).toBe('auto_deny');
  });

  it('end to end: the tools are offered only with Labs on and a person watching; each action asks, "for this session" covers the app for ten minutes', async () => {
    const dir = tmp();
    const store = openStore({ file: ':memory:' });
    store.workspace.update({ labsDesktop: true, desktopApps: ['Notes'] });
    const bus = new EventBus();
    const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
    await runtime.start();
    const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
    const fake = fakeDriver();
    const desktop = new DesktopService(store, bus, { driver: fake.driver, attachmentDir: dir, interrupt: (id) => orchestrator.interrupt(id) });
    orchestrator.attachDesktop(desktop);
    const ada = store.bots.create({ name: 'Ada', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    const deps = { store, bus, orchestrator, desktop, desktopSupported: true, workspaceDir: dir } as unknown as RpcDeps;
    const call = <T,>(m: string, p: unknown) => dispatch(m, p, deps) as Promise<T>;
    const pending = async (): Promise<Approval> => {
      for (let i = 0; i < 100; i += 1) {
        const a = store.approvals.listPending()[0];
        if (a) return a;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error('no approval came');
    };

    await desktop.prime(ada.id);
    const th = store.threads.create({ channelId: store.channels.dmFor(ada.id, ada.name).id, botId: ada.id });
    // Not offered by default, even with Labs on: asked for in the person's own message here.
    const one = await orchestrator.startRun({ threadId: th.id, botId: ada.id, prompt: 'use my computer: use:computer_type {"text":"eggs"}' });
    const first = await pending();
    expect(first).toMatchObject({ kind: 'computer', target: 'computer Notes' });
    await call('approval.decide', { approvalId: first.id, decision: 'approve_for_session' });
    await orchestrator.waitFor(one.runId);
    expect(fake.did).toEqual(['type eggs']);
    expect(store.computerActions.list()[0]).toMatchObject({ approvalId: first.id, outcome: 'done' });

    // Within ten minutes, the same app: no card.
    const two = await orchestrator.startRun({ threadId: th.id, botId: ada.id, prompt: 'use my computer again: use:computer_type {"text":"milk"}' });
    await orchestrator.waitFor(two.runId);
    expect(fake.did).toEqual(['type eggs', 'type milk']);
    expect(store.approvals.listByRun(two.runId)[0]).toMatchObject({ state: 'granted', decidedBy: 'policy' });

    // A run that did not ask for the screen and got no yes: the tools are not there.
    const plain = await orchestrator.startRun({ threadId: th.id, botId: ada.id, prompt: 'use:computer_type {"text":"nope"}' });
    await orchestrator.waitFor(plain.runId);
    expect(fake.did).toHaveLength(2);

    // Nobody watching: the tools are not even there.
    const th2 = store.threads.create({ channelId: store.channels.dmFor(ada.id, ada.name).id, botId: ada.id });
    const night = await orchestrator.startRun({ threadId: th2.id, botId: ada.id, prompt: 'use:computer_type {"text":"x"}', unattended: true, initiator: 'routine' });
    await orchestrator.waitFor(night.runId);
    expect(fake.did).toHaveLength(2);

    // The audit is readable over the protocol.
    expect((await call<unknown[]>('computer.audit', {})).length).toBe(2);
    expect(await call('computer.status', {})).toMatchObject({ supported: true, halted: false });
    await orchestrator.shutdown();
    await runtime.stop();
  });
});
