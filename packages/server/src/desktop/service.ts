/**
 * Desktop control on the daemon (E8.2, E8.3): the rules in
 * core/src/computer.ts, the driver in driver.ts, and the audit.
 *
 * One per workspace (Labs and the app list are the workspace's), sharing the
 * computer's one driver. Nothing reaches the driver without passing, in this
 * order: the kill switch, Labs, the app in front against the allowlist, and
 * the password and payment refusals. The approval itself was asked before the
 * tool ran (approval kind `computer`); its id comes in with the action and
 * goes into the audit.
 */

import {
  auditDetail,
  describeDesktopAction,
  refuseDesktopAction,
  TOOL_IMAGES,
  type DesktopAction,
  type Id,
  type WindowBounds,
} from '@harness/core';
import type { Store } from '@harness/store';
import { acceptArtifact, storeArtifact } from '../artifacts.js';
import type { EventBus } from '../bus.js';
import type { DesktopDriver } from './driver.js';

export interface ActResult {
  ok: boolean;
  text: string;
  /** For a screenshot: the picture, for the model. */
  [TOOL_IMAGES]?: Array<{ mediaType: string; base64: string }>;
}

export class DesktopService {
  /** The kill switch. Set by `stop()`; cleared only by the person (`resume()`). */
  private halted = false;
  private readonly lastFront = new Map<Id, string>();
  /** Bots that used the computer in this run, for the kill switch to stop. */
  private readonly activeRuns = new Set<Id>();
  /**
   * The person's yes, per run (request_computer_control): which apps. Desktop
   * control is a last resort, opt-in per run, so no run has a grant until the
   * person gives one, and it ends with the run.
   */
  private readonly grants = new Map<Id, string[]>();

  constructor(
    private readonly store: Store,
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly opts: {
      driver: DesktopDriver | null;
      attachmentDir?: string;
      /** Stop a run (the orchestrator's interrupt). */
      interrupt?: (runId: Id) => Promise<void>;
    },
  ) {}

  /** Whether the tools are offered: Labs on, a driver for this computer, not stopped. */
  available(): boolean {
    return Boolean(this.opts.driver) && this.store.workspace.get().labsDesktop === true && !this.halted;
  }

  get isHalted(): boolean {
    return this.halted;
  }

  /** The app last seen in front for this bot: the approval card's target. */
  lastApp(botId: Id): string {
    return this.lastFront.get(botId) ?? '';
  }

  /**
   * Read the app in front before the bot's first action, so its first
   * approval card names the app (and "for this session" covers that app)
   * rather than saying "the screen". Called when a session opens.
   */
  async prime(botId: Id): Promise<void> {
    if (!this.opts.driver || this.lastFront.has(botId)) return;
    const f = await this.opts.driver.front().catch(() => null);
    if (f?.app) this.lastFront.set(botId, f.app);
  }

  /** The kill switch: refuse everything, and stop every run that has used the computer. */
  async stop(): Promise<{ stopped: number }> {
    this.halted = true;
    const runs = [...this.activeRuns];
    this.activeRuns.clear();
    for (const id of runs) await this.opts.interrupt?.(id).catch(() => undefined);
    this.bus.emit('computer.state', { halted: true, active: false });
    return { stopped: runs.length };
  }

  resume(): void {
    this.halted = false;
    this.bus.emit('computer.state', { halted: false, active: false });
  }

  /** The person said yes to controlling these apps, for this run only. */
  grant(runId: Id, apps: readonly string[]): void {
    this.grants.set(runId, [...apps]);
  }

  /** The apps granted to this run, or null when the person has not said yes. */
  grantFor(runId: Id): readonly string[] | null {
    return this.grants.get(runId) ?? null;
  }

  /** A run ended: it no longer holds the computer. */
  released(runId: Id): void {
    this.grants.delete(runId);
    if (this.activeRuns.delete(runId) && this.activeRuns.size === 0) this.bus.emit('computer.state', { halted: this.halted, active: false });
  }

  private keep(jpeg: Buffer | null): string | null {
    const dir = this.opts.attachmentDir;
    if (!jpeg || !dir) return null;
    const a = acceptArtifact({ name: 'screen.jpg', mediaType: 'image/jpeg', data: jpeg });
    storeArtifact(dir, a);
    return a.sha256;
  }

  async act(
    action: DesktopAction,
    ctx: { runId: Id; botId: Id; approvalId?: Id | null; /** Offered because the person's own message asked: the workspace list alone. */ askedInMessage?: boolean },
  ): Promise<ActResult> {
    const driver = this.opts.driver;
    const ws = this.store.workspace.get();
    const refuse = (text: string, app = ''): ActResult => {
      this.store.computerActions.record({ runId: ctx.runId, botId: ctx.botId, tool: action.kind, app, detail: auditDetail(action), outcome: 'refused', error: text, approvalId: ctx.approvalId ?? null });
      return { ok: false, text: `Refused: ${text}` };
    };
    if (this.halted) return refuse('the person stopped computer use with the kill switch. Do not try again in this run.');
    if (!driver) return refuse('this computer has no desktop control (it is built for macOS and Windows).');
    if (!ws.labsDesktop) return refuse('desktop control is off. The person turns it on in Settings → Labs.');

    const granted = this.grants.get(ctx.runId) ?? null;
    if (!granted && !ctx.askedInMessage) {
      return refuse('the person has not said yes to desktop control in this run. Call request_computer_control first, and only for something no other tool of yours can do.');
    }

    let front: { app: string; title: string; bounds?: WindowBounds | null };
    try {
      front = await driver.front();
    } catch (err) {
      return refuse(`the app in front could not be read (${err instanceof Error ? err.message : String(err)}). On a Mac, the person allows this app under Privacy & Security → Accessibility.`);
    }
    this.lastFront.set(ctx.botId, front.app);
    const why = refuseDesktopAction(action, {
      frontApp: front.app,
      windowTitle: front.title,
      allowlist: ws.desktopApps ?? [],
      ...(front.bounds === undefined ? {} : { bounds: front.bounds }),
      granted,
    });
    if (why) return refuse(why, front.app);

    if (!this.activeRuns.has(ctx.runId)) {
      this.activeRuns.add(ctx.runId);
      this.bus.emit('computer.state', { halted: false, active: true, botId: ctx.botId, app: front.app });
    }

    let before: string | null = null;
    let after: Buffer | null = null;
    let shown: { width: number; height: number } | null = null;
    try {
      if (action.kind !== 'screenshot') before = this.keep((await driver.screenshot().catch(() => null))?.jpeg ?? null);
      switch (action.kind) {
        case 'screenshot':
          break;
        case 'click':
          await driver.click(action.x, action.y, action.button ?? 'left', action.double === true);
          break;
        case 'type':
          await driver.type(action.text);
          break;
        case 'key':
          await driver.key(action.keys);
          break;
        case 'scroll':
          await driver.scroll(action.dy);
          break;
        case 'open_app':
          await driver.openApp(action.app);
          await new Promise((r) => setTimeout(r, 800));
          break;
        default:
      }
      const screen = await driver.screenshot().catch(() => null);
      after = screen?.jpeg ?? null;
      shown = screen ? { width: screen.width, height: screen.height } : null;
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.store.computerActions.record({ runId: ctx.runId, botId: ctx.botId, tool: action.kind, app: front.app, detail: auditDetail(action), outcome: 'failed', error: text, approvalId: ctx.approvalId ?? null, beforeSha: before });
      return { ok: false, text: `That did not work: ${text}` };
    }
    const now = await driver.front().catch(() => front);
    this.lastFront.set(ctx.botId, now.app);
    this.store.computerActions.record({
      runId: ctx.runId,
      botId: ctx.botId,
      tool: action.kind,
      app: front.app,
      detail: auditDetail(action),
      outcome: 'done',
      approvalId: ctx.approvalId ?? null,
      beforeSha: before,
      afterSha: this.keep(after),
    });
    const where = `The app in front is ${now.app || 'unknown'}${now.title ? ` -- "${now.title}"` : ''}.`;
    if (action.kind === 'screenshot') {
      return {
        ok: true,
        text: `The screen is ${shown?.width ?? '?'} by ${shown?.height ?? '?'}; clicks use the same coordinates. ${where}`,
        ...(after ? { [TOOL_IMAGES]: [{ mediaType: 'image/jpeg', base64: after.toString('base64') }] } : {}),
      };
    }
    return { ok: true, text: `${describeDesktopAction(action, front.app)}: done. ${where} Take a screenshot to see the result.` };
  }
}
