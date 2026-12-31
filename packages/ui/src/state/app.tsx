import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type {
  RunDetail,
  DeviceView,
  DevicesList,
  Approval,
  Effort,
  FolderGrant,
  Bootstrap,
  Bot,
  Channel,
  Connector,
  Id,
  Message,
  MethodName,
  MethodParams,
  MethodResults,
  PackImportSummary,
  ProviderResult,
  RuntimeSetupAction,
  RuntimeSetupOutcome,
  ReportBase,
  ReportContext,
  ReportPayload,
  Repo,
  Routine,
  Skill,
  Thread,
  Workspace,
  WorkspaceSwitch,
  SharedAvailable,
  SharedMembers,
  SharedTeam,
  SharedVersion,
  SharingView,
} from '@harness/core';
import { composeReport, PROTOCOL_VERSION } from '@harness/core';
import { reportLaunch } from '../lib/launchMarks.js';
import { shouldSuggestSkill } from '@harness/core';
import { teamTemplate, type FirstAnswerView, type PerfSnapshot } from '@harness/core';
import { Connection } from '../client/connection.js';
import { FIXTURE_UNREAD, FixtureTransport, fixturesRequested } from '../client/fixtures.js';
import type {
  Artifact,
  Attachment,
  EventName,
  DataTarget,
  EventPayloads,
  InboundAttachment,
} from '@harness/core';
import type { Transport } from '../client/transport.js';
import { withEar } from '../client/heard.js';
import { RequestError } from '../client/transport.js';
import { readableOn } from '../lib/format.js';
import { queueComposerFill } from '../lib/composerFill.js';
import { markWelcomed, resolveUiMode, setUiMode } from '../lib/uiMode.js';
import { IDLE, connectedLine, waitingFor } from '../lib/lobstackSignIn.js';
import { setupKept } from '../desktop/setup/kept.js';
import { seedRuns } from '../lib/liveRuns.js';
import { openUrl } from '../lib/openUrl.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import { localTimeZone } from '../lib/cron.js';
import { focusMainWindow } from '../lib/platform.js';
import { terminalState } from '../lib/terminalState.js';
import { finishedUnseen, unread } from '../lib/unread.js';
import { loginIdOf, savedRule } from '../lib/remembered.js';
import { Notifier, needsYouEvent, runEvent, setAppNotifier, shellPlatform, subscribePrefs } from '../lib/notify.js';
import { startedIn } from '../desktop/spaces.js';
import { Store, activeBotId, dmChannelFor, type AppState, type Drawer, type View } from './store.js';

/** What the window tells the daemon when it connects: its own time zone, so a
    routine a bot makes runs on this person's clock (#82). */
function bootstrapParams(): { timeZone?: string } {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return timeZone ? { timeZone } : {};
  } catch {
    return {};
  }
}

/** What the store hears. Everything its `handle` knows belongs here (store.test.ts). */
export const EVENTS: readonly EventName[] = [
  'message.created',
  'message.delta',
  'message.updated',
  'run.updated',
  'step.created',
  'step.updated',
  'approval.requested',
  'approval.resolved',
  'presence.updated',
  'connector.updated',
  'routine.updated',
  'routine.missed',
  'trigger.updated',
  'trigger.removed',
  'trigger.issued',
  'routine.removed',
  'bot.updated',
  'thread.updated',
  'channel.updated',
  'artifact.created',
  'provider.changed',
  'provider.signInStarted',
  'provider.signInResult',
  'workspace.updated',
  'phone.updated',
  'account.changed',
  'notice',
  'share.updated',
  'lock.changed',
  'agents.paused',
  'backup.changed',
  'repo.updated',
  'skill.updated',
  'skill.removed',
];

/* The theme choice and the skin: kept on this device (skins/appearance.ts). */
export { applySkin, applyTheme, readSkin, readTheme, useAppearance, type ThemeChoice } from '../skins/appearance.js';

/**
 * The one place the product's identity reaches the stylesheet.
 *
 * The accent colours come from the bootstrap payload, which the daemon reads
 * from product.config.json. No component ever names a colour for the brand.
 *
 * Both are optional, and unset is the shipping configuration: tokens.css then
 * paints the design system's own accent, which is ink on the light ground and
 * paper on the dark one. That pair cannot be expressed as one hex, which is
 * why this writes `--accent-light` and `--accent-dark` as separate variables
 * and lets the theme blocks choose, rather than writing `--accent` directly.
 * An inline style on :root wins over every theme block, so writing `--accent`
 * here would have frozen one value across both themes -- which is exactly what
 * put a dark-green button on a dark ground.
 */
export function applyProduct(product: Bootstrap['product']): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  const light = product.accentColor;
  const dark = product.accentColorDark ?? product.accentColor;
  if (light) {
    root.style.setProperty('--accent-light', light);
    root.style.setProperty('--accent-fg-light', readableOn(light));
  } else {
    root.style.removeProperty('--accent-light');
    root.style.removeProperty('--accent-fg-light');
  }
  if (dark) {
    root.style.setProperty('--accent-dark', dark);
    root.style.setProperty('--accent-fg-dark', readableOn(dark));
  } else {
    root.style.removeProperty('--accent-dark');
    root.style.removeProperty('--accent-fg-dark');
  }
  if (globalThis.document) globalThis.document.title = product.displayName;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

/**
 * Everything the UI can ask the daemon to do, in one object.
 *
 * Components never touch the transport. That keeps the "the client may not
 * reach past the protocol" rule enforceable by reading one file.
 */

/**
 * The one sentence worth showing when the window and the daemon disagree.
 *
 * Exact match, not ">=". A daemon newer than the window is exactly as likely
 * to hand it a shape it does not know as an older one is to omit a field, and
 * "refuse and say why" is the same right answer in both directions. The
 * message names the daemon's release when it sent one -- an old daemon, which
 * is the case that matters most, predates the field and did not.
 */
function protocolMismatch(b: Bootstrap): string | null {
  if (b.protocolVersion === PROTOCOL_VERSION) return null;
  const theirs = b.daemonVersion ? `version ${b.daemonVersion}` : 'an older version';
  return (
    `This window and the Lobstack running in the background are different ` +
    `versions (window ${PROTOCOL_VERSION}, background ${b.protocolVersion}, ${theirs}), ` +
    `so nothing here would be trustworthy. Quit Lobstack completely — check that ` +
    `no leftover copy is still running — and open it again.`
  );
}

/** How long createTeam waits to read the workspace again when the first read after making a team failed. */
const TEAM_REFRESH_RETRY_MS = 2000;

export class Actions {
  constructor(
    readonly store: Store,
    readonly transport: Transport,
  ) {}

  #fail(err: unknown): void {
    /* Locked while it was asking. The lock screen says so; `boot` asks again when it opens. */
    if (err instanceof RequestError && err.code === 'locked') return this.store.set({ locked: true });
    const message = err instanceof Error ? err.message : String(err);
    this.store.toast('error', message);
  }

  /* ---------------------------- send report ---------------------------- */

  /** Which crash this window has already offered, so a reconnect does not ask twice. */
  #crashOffered: string | null = null;

  /**
   * Last run crashed: say so once, with the button. Offering is all this does;
   * the toast's button opens the dialog, and the dialog's Send is the only
   * thing that sends.
   */
  #offerCrashReport(b: Bootstrap): void {
    const crash = b.previousCrash;
    if (!crash || this.#crashOffered === crash.at) return;
    this.#crashOffered = crash.at;
    if (setupKept.get().crash) return void this.#sendCrash();
    this.store.toast('warn', 'Lobstack stopped unexpectedly last time, and started again.', {
      label: 'Send report',
      run: () => this.openCrashReport(),
    });
  }

  /** The person turned on "Send crash reports": what stopped and when, without the log, and a line that says it went. */
  async #sendCrash(): Promise<void> {
    const crash = this.store.getSnapshot().previousCrash;
    const got = await this.prepareReport({ kind: 'daemon', what: 'Lobstack stopped unexpectedly', message: crash?.message ?? '', stack: crash?.stack ?? null });
    if (!got?.canSend) return;
    const sent = await this.sendReport(composeReport({ ...got.base, log: [], logNote: 'Sent by itself, so the log was left out.' }));
    if (sent.ok) this.store.toast('info', 'LobstackOS stopped last time. What happened was sent, as you chose in setup');
  }

  openCrashReport(): void {
    const crash = this.store.getSnapshot().previousCrash;
    this.store.openReport({
      kind: 'daemon',
      what: 'Lobstack stopped unexpectedly',
      message: crash?.message ?? '',
      stack: crash?.stack ?? null,
    });
  }

  /**
   * Gather what the daemon knows, cleaned. Sends nothing.
   *
   * `null` when the daemon cannot answer -- it is the thing that failed, or it
   * is older than this feature -- and the dialog builds what it can locally
   * and offers Copy.
   */
  async prepareReport(context: ReportContext): Promise<{ base: ReportBase; canSend: boolean } | null> {
    if (this.transport.status() !== 'open') return null;
    try {
      return await this.transport.request('report.prepare', context);
    } catch {
      return null;
    }
  }

  /** The one call that sends. Only the dialog's Send button reaches it, and `#sendCrash` for someone who asked for that. */
  async sendReport(payload: ReportPayload): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
    /*
     * Not while reconnecting. The connection holds requests through a short
     * restart and sends them when the socket is back, which is right for an
     * approval and wrong here: a report goes when the person presses Send, or
     * not at all. Nothing about it is kept for later.
     */
    if (this.transport.status() !== 'open') {
      return { ok: false, message: 'The background service is not reachable right now, so nothing was sent.' };
    }
    try {
      const { id } = await this.transport.request('report.send', { payload });
      if (payload.kind === 'daemon') this.store.clearPreviousCrash();
      return { ok: true, id };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /* ---------------- people with access ---------------- */

  /* ---------------- approve from your phone ---------------- */

  /**
   * Every phone call answers with the whole view, which lands in the store.
   * A failure is toasted and answers false.
   */
  async phone<
    M extends
      | 'phone.status'
      | 'phone.pair'
      | 'phone.pairConfirm'
      | 'phone.pairCancel'
      | 'phone.remove'
      | 'phone.setWindow'
      | 'phone.telegramConnect'
      | 'phone.telegramCancel'
      | 'phone.telegramRemove',
  >(
    method: M,
    params: MethodParams[M],
  ): Promise<boolean> {
    try {
      const phone = await this.transport.request(method, params);
      this.store.set({ phone });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** Null when the daemon keeps no list of people (an older one). */
  async listPeople(): Promise<MethodResults['people.list'] | null> {
    try {
      return await this.transport.request('people.list', {});
    } catch {
      return null;
    }
  }

  /** The token comes back here once. The caller shows it and then forgets it. */
  async addPerson(
    name: string,
    role: 'admin' | 'member',
  ): Promise<{ ok: true; token: string; name: string } | { ok: false; message: string }> {
    try {
      const added = await this.transport.request('people.add', { name, role });
      this.store.setShared(true);
      return { ok: true, token: added.token, name: added.person.name };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async removePerson(name: string): Promise<boolean> {
    try {
      await this.transport.request('people.remove', { name });
      const left = await this.listPeople();
      if (left) this.store.setShared(left.people.length > 0);
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async dismissCrash(): Promise<void> {
    this.store.clearPreviousCrash();
    try {
      await this.transport.request('report.dismissCrash', {});
    } catch {
      // Forgotten here either way; the daemon forgets it at its next start.
    }
  }

  async boot(): Promise<void> {
    try {
      const was = this.store.getSnapshot().activeWorkspaceId;
      const b = await this.transport.request('system.bootstrap', bootstrapParams());
      if (this.store.getSnapshot().locked) this.store.set({ locked: false });

      /*
       * Is this window talking to a daemon it understands?
       *
       * Asked before anything is applied, because the alternative is finding
       * out one missing field at a time. A 0.4.x window reached a 0.3.1 daemon
       * on a real machine -- the shell attaches to whatever is already
       * listening on the daemon port, and a stale install was -- and the first
       * symptom was `attachments is not iterable` in a toast, four times, over
       * a window still showing the previous conversation. Nothing said the two
       * halves were different versions, which was the only fact that mattered.
       *
       * `bootError` rather than a toast: this is the boot screen's one
       * explanation and it must not vanish after six seconds.
       */
      const mismatch = protocolMismatch(b);
      if (mismatch) {
        this.store.set({ bootError: mismatch });
        return;
      }

      /*
       * A reconnect can land in a different workspace.
       *
       * The daemon remembers which one was open across a restart, and another
       * window can switch while this one is offline. Whatever this client is
       * still holding -- the open thread, its messages, its run traces --
       * belongs to the workspace it left, and re-reading a thread id from
       * somewhere else only produces a "not found" toast.
       */
      if (was && was !== b.activeWorkspaceId) this.store.forgetWorkspaceContents();
      applyProduct(b.product);
      this.store.applyBootstrap(b);
      this.#applyUiMode(was);
      this.#offerCrashReport(b);
      await Promise.all([
        this.refreshApprovals(),
        this.refreshSpend(),
        this.refreshFirstAnswer(),
        this.refreshProvider(),
        this.refreshAccount(),
        this.refreshSharing(),
        this.refreshLiveRuns(),
        this.refreshImprovementCounts(),
        // The bootstrap carries the repositories; a daemon from before it did
        // does not, and a bound bot must not read as "removed" because of that.
        this.store.getSnapshot().reposLoaded ? undefined : this.refreshRepos(),
      ]);
      /* The window has its data: the end of a launch, told to the daemon once (lib/launchMarks.ts). */
      reportLaunch((name, at) => this.transport.request('perf.mark', { name, at }));

      // A sign-in that was waiting when the connection dropped, and that the
      // daemon no longer has (it finished, or the daemon restarted): its
      // result went to nobody, so stop showing a code nothing is waiting on.
      const signIn = this.store.getSnapshot();
      if (signIn.engineSignIn.kind === 'waiting' && signIn.provider && !signIn.provider.lobstack.signIn) {
        this.store.setEngineSignIn(IDLE);
      }

      const state = this.store.getSnapshot();
      if (state.bots.length === 0) {
        this.store.setView({ kind: 'first_bot', landing: true });
        return;
      }
      if (state.view.kind === 'thread' && state.thread) {
        // Reconnect: keep the user where they were, but re-read the thread.
        await this.openThread(state.thread.id);
        return;
      }
      // A view that is not a thread stays put -- unless it is a thread view
      // whose thread was just dropped with the workspace it belonged to, which
      // would otherwise leave an empty centre with nothing to open it.
      if (state.view.kind !== 'first_bot' && state.view.kind !== 'thread') return;
      /*
       * Launch lands on Home, not in whichever bot happened to be first.
       * Opening a DM said "talk to this bot" when the question on opening the
       * app is "what is going on" -- and the bot that needed you was only
       * chosen if it had an approval, never if it had failed overnight.
       */
      this.store.setView({ kind: 'home' });
    } catch (err) {
      /*
       * Keep it, do not only toast it.
       *
       * The daemon answering `system.bootstrap` with an error is the state
       * that exists precisely because it no longer exits when a workspace
       * will not open. The socket is up, so nothing else on the boot screen
       * has anything to say, and a toast that disappears after six seconds is
       * not where you put the only explanation there is.
       */
      if (err instanceof RequestError && err.code === 'locked') return this.store.set({ locked: true, bootError: null });
      this.store.set({ bootError: err instanceof Error ? err.message : String(err) });
      this.#fail(err);
    }
  }

  /**
   * The inbox, both halves of it.
   *
   * The queue and the audit trail are read together because they are one
   * screen: deciding something moves it from the first list to the second, and
   * a client that refreshed only the queue would show a decision disappearing
   * into nowhere.
   */
  async refreshApprovals(): Promise<void> {
    try {
      const [pending, decided] = await Promise.all([
        this.transport.request('approval.list', {}),
        this.transport.request('approval.history', { limit: 20 }),
      ]);
      this.store.setPendingApprovals(pending);
      this.store.setDecisions(decided);
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Settings › Permissions › Folders: the folders agents read without asking. Empty when they cannot be had. */
  async listFolders(): Promise<FolderGrant[]> {
    try {
      return await this.transport.request('folders.list', {});
    } catch (err) {
      this.#fail(err);
      return [];
    }
  }

  /** Take a folder back: the agent asks again from its next read there. */
  async revokeFolder(id: Id): Promise<boolean> {
    try {
      await this.transport.request('folders.revoke', { id });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /**
   * Undo on a card that kept a standing yes (UX 20, lib/remembered.ts): the
   * same removal Settings makes -- the folder grant Permissions lists, or this
   * agent off the login, as Vault does. True when it is gone. A yes for this
   * conversation keeps nothing, so there is nothing to undo.
   */
  async undoRemembered(approval: Approval): Promise<boolean> {
    const saved = savedRule(approval, '');
    if (!saved) return false;
    try {
      if (saved.kind === 'folder') {
        const grant = (await this.transport.request('folders.list', {})).find((g) => g.botId === approval.botId && g.path === saved.folder);
        /* Already taken back somewhere else: the card's promise holds. */
        if (!grant) return true;
        await this.transport.request('folders.revoke', { id: grant.id });
        return true;
      }
      if (saved.kind === 'login') {
        const id = loginIdOf(approval.target);
        const login = id ? (await this.transport.request('login.list', {})).find((l) => l.id === id) : undefined;
        if (!login) return true;
        if (!login.agents.includes(approval.botId)) return true;
        await this.transport.request('login.save', {
          id: login.id,
          site: login.site,
          username: login.username,
          includeSubdomains: login.includeSubdomains,
          allowUnattended: login.allowUnattended,
          agents: login.agents.filter((a) => a !== approval.botId),
        });
        return true;
      }
      return false;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /**
   * Install-to-first-answer, re-read at boot and after a run finishes while
   * the question is still open. Quiet on failure: an older daemon has no
   * such method, and the question simply never appears.
   */
  async refreshFirstAnswer(): Promise<void> {
    try {
      this.store.set({ firstAnswer: await this.transport.request('firstAnswer.get', {}) });
    } catch {
      /* nothing to ask about */
    }
  }

  /** Whether a finished run could be the one the question waits for. */
  firstAnswerOpen(): boolean {
    const v = this.store.getSnapshot().firstAnswer;
    return !v || (v.share.available && !v.share.asked && v.seconds === null);
  }

  /**
   * The person's Yes or No, under the reply or in Settings. Either is final
   * for the question; Yes sends the number once (server firstAnswer.ts).
   */
  async answerFirstAnswer(on: boolean): Promise<FirstAnswerView | null> {
    const v = await this.ask('firstAnswer.share', { on });
    if (v) this.store.set({ firstAnswer: v });
    return v;
  }

  async refreshSpend(): Promise<void> {
    try {
      this.store.setSpend(await this.transport.request('spend.summary', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  async refreshRoutines(): Promise<void> {
    try {
      this.store.setRoutines(await this.transport.request('routine.list', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /* ---------------- triggers (M3) ---------------- */

  async refreshTriggers(): Promise<void> {
    try {
      this.store.setTriggers(await this.transport.request('trigger.list', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  async refreshTriggerCatalog(): Promise<void> {
    /* Idempotent and cached in the store. The catalogue is fixed for the life of
       a daemon, so this is one request a session at most. */
    if (this.store.getSnapshot().triggerCatalog.length > 0) return;
    try {
      this.store.setTriggerCatalog(await this.transport.request('trigger.catalog', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Make a trigger, and hand back the secret ONCE.
   *
   * The secret is in this result and nowhere else: `Trigger` has no field for it,
   * so no later `trigger.list` can carry it, and the store never holds it. The
   * caller shows it and forgets it -- which is why this returns it rather than
   * putting it into state where a re-render could keep it alive.
   */
  async createTrigger(
    params: MethodParams['trigger.create'],
  ): Promise<MethodResults['trigger.create'] | null> {
    try {
      const made = await this.transport.request('trigger.create', params);
      this.store.handle('trigger.updated', { trigger: made.trigger });
      return made;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async updateTrigger(
    triggerId: Id,
    patch: Omit<MethodParams['trigger.update'], 'triggerId'>,
  ): Promise<boolean> {
    try {
      const trigger = await this.transport.request('trigger.update', { triggerId, ...patch });
      this.store.handle('trigger.updated', { trigger });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async rotateTriggerSecret(triggerId: Id): Promise<string | null> {
    try {
      const { secret } = await this.transport.request('trigger.rotateSecret', { triggerId });
      return secret;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async removeTrigger(triggerId: Id): Promise<boolean> {
    try {
      await this.transport.request('trigger.remove', { triggerId });
      this.store.handle('trigger.removed', { triggerId });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async triggerEvents(triggerId: Id): Promise<MethodResults['trigger.events'] | null> {
    try {
      return await this.transport.request('trigger.events', { triggerId });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** Fire once with a sample event. The answer says what happened, in words. */
  async testTrigger(triggerId: Id, dryRun = false): Promise<MethodResults['trigger.test'] | null> {
    try {
      return await this.transport.request('trigger.test', { triggerId, ...(dryRun ? { dryRun } : {}) });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** A new lobstack.ai address for a webhook trigger, shown once. */
  async rotateTriggerUrl(triggerId: Id): Promise<string | null> {
    try {
      const { url } = await this.transport.request('trigger.rotateUrl', { triggerId });
      return url;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async triggerInboxStatus(): Promise<MethodResults['trigger.inboxStatus'] | null> {
    try {
      return await this.transport.request('trigger.inboxStatus', {});
    } catch {
      return null;
    }
  }

  async connectorTools(connectorId: Id): Promise<{ tools: Array<{ name: string; description: string }>; error: string | null }> {
    try {
      const out = await this.transport.request('trigger.connectorTools', { connectorId });
      return { tools: out.tools, error: null };
    } catch (err) {
      return { tools: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** A trigger's create call, with its error handed back rather than toasted: the form shows it. */
  async createTriggerChecked(
    params: MethodParams['trigger.create'],
  ): Promise<{ ok: true; made: MethodResults['trigger.create'] } | { ok: false; message: string }> {
    try {
      const made = await this.transport.request('trigger.create', params);
      this.store.handle('trigger.updated', { trigger: made.trigger });
      return { ok: true, made };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Forget an address shown once. */
  dismissIssued(triggerId: Id): void {
    this.store.dismissIssued(triggerId);
  }

  async refreshConnectors(): Promise<void> {
    try {
      this.store.setConnectors(await this.transport.request('connector.list', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Ask the daemon to look at the credential again. Drives the sign-in gate. */
  async refreshAuth(): Promise<void> {
    try {
      this.store.setAuth(await this.transport.request('system.auth', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Which engine is stored, and which keys are on file. Never the keys. */
  async refreshProvider(): Promise<void> {
    try {
      this.store.setProvider(await this.transport.request('provider.get', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Everything a provider answer changes, applied in one place.
   *
   * `provider.set` and `provider.test` both return the new stored view, the
   * engine's own verdict on its credential, and that engine's models -- and all
   * three have to land together. Applying the view without the auth leaves the
   * sign-in gate up after a switch that fixed it; applying the auth without the
   * models leaves the bot editor offering models the new engine will refuse.
   */
  #applyProvider(result: ProviderResult): void {
    this.store.setProvider(result.provider);
    this.store.setAuth(result.auth);
    this.store.set({ engine: result.provider.engine, models: result.models });
  }

  /**
   * Switch engines, or write a key for the one already chosen.
   *
   * The failure is returned rather than toasted: the two refusals that matter
   * -- a bot mid-turn, and a launch flag holding the engine -- are sentences
   * about the button that was just pressed, and they belong beside it rather
   * than in a corner of the screen that will fade.
   */
  async setProvider(
    params: MethodParams['provider.set'],
  ): Promise<{ ok: true; result: ProviderResult } | { ok: false; message: string }> {
    try {
      const result = await this.transport.request('provider.set', params);
      this.#applyProvider(result);
      return { ok: true, result };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Forget one vendor's own key, leaving the others and the engine choice as
   * they are. Returned rather than toasted, like `setProvider`.
   */
  async forgetVendorKey(
    vendor: MethodParams['provider.forgetKey']['vendor'],
  ): Promise<{ ok: true; result: ProviderResult } | { ok: false; message: string }> {
    try {
      const result = await this.transport.request('provider.forgetKey', { vendor });
      this.#applyProvider(result);
      return { ok: true, result };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Ask the engine in force whether its credential works. Changes nothing. */
  async testProvider(): Promise<
    { ok: true; result: ProviderResult } | { ok: false; message: string }
  > {
    try {
      const result = await this.transport.request('provider.test', {});
      this.#applyProvider(result);
      return { ok: true, result };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Settings › Runtime: look for an agent program again, install it, or run
   * its own sign-in (`runtimes.setup`). The models come back with it, so the
   * row says "installed" or "signed in" the moment the daemon knows.
   */
  async setupRuntime(runtime: string, action: RuntimeSetupAction): Promise<RuntimeSetupOutcome> {
    try {
      const { models, ...outcome } = await this.transport.request('runtimes.setup', { runtime, action });
      if (Array.isArray(models)) this.store.set({ models });
      /*
       * A sign-in running in the terminal panel is only a sign-in if the
       * person can see it. Root cause of "I press Sign in and nothing
       * happens" (Brandon, 0.11.32 on Windows): the daemon opened the
       * terminal and typed the login, but the panel stayed shut, under the
       * Settings dialog. So Settings closes and the panel comes up on it.
       */
      if (outcome.state === 'signing_in' && outcome.terminalId) {
        this.store.closeSettings();
        terminalState.show(outcome.terminalId);
        this.store.toast('info', outcome.message);
      }
      return outcome;
    } catch (err) {
      return { ok: false, state: 'error', message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * What the signed-in Lobstack account has left, for its card. Null on any
   * failure, quietly: a balance the card cannot show is no reason for a toast.
   */
  async lobstackBalance(): Promise<MethodResults['provider.balance']['balance']> {
    try {
      return (await this.transport.request('provider.balance', {})).balance;
    } catch {
      return null;
    }
  }

  /*
   * "Log In with Lobstack". The daemon holds the claim, stores the key and
   * switches engines itself; the window opens the page, shows the code and
   * hears how it ended. See server/engineSignIn.ts.
   *
   * The phase lives in the store, not in a button, so every place that offers
   * the sign-in shows the same one. A press while one is starting or waiting
   * does nothing: the daemon would join it anyway, but the flag below also
   * holds against two presses landing before the first answer re-renders the
   * button away.
   */
  #signingIn = false;

  async engineSignIn(): Promise<void> {
    const phase = this.store.getSnapshot().engineSignIn;
    if (this.#signingIn || phase.kind === 'starting' || phase.kind === 'waiting') return;
    this.#signingIn = true;
    this.store.setEngineSignIn({ kind: 'starting' });
    try {
      let started: MethodResults['provider.signIn'];
      try {
        started = await this.transport.request('provider.signIn', {});
      } catch (err) {
        // "Cannot reach Lobstack" is a sentence about the button just pressed.
        this.store.setEngineSignIn({ kind: 'failed', message: err instanceof Error ? err.message : String(err) });
        return;
      }
      this.store.setEngineSignIn(waitingFor(started));
      const opened = await openUrl(started.url).then(
        () => true,
        () => false,
      );
      if (!opened) {
        const now = this.store.getSnapshot().engineSignIn;
        if (now.kind === 'waiting' && now.claimId === started.claimId) {
          this.store.setEngineSignIn({ ...now, openFailed: true });
        }
      }
    } finally {
      this.#signingIn = false;
    }
  }

  /** Stop waiting. The daemon tells every other window, too. */
  engineSignInCancel(): void {
    const phase = this.store.getSnapshot().engineSignIn;
    if (phase.kind === 'waiting') {
      void this.transport.request('provider.signInCancel', { claimId: phase.claimId }).catch(() => undefined);
    }
    this.store.setEngineSignIn(IDLE);
  }

  /** Put the sign-in back to its button: after a failure, or to dismiss a success. */
  engineSignInReset(): void {
    this.store.setEngineSignIn(IDLE);
  }

  /**
   * Forget the Lobstack key on this computer. Returned rather than toasted,
   * like `setProvider`: "a bot is working" belongs beside the button.
   */
  async engineSignOut(): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      const result = await this.transport.request('provider.signOut', {});
      this.#applyProvider(result);
      this.store.setEngineSignIn(IDLE);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  onEngineSignInResult(handler: (result: EventPayloads['provider.signInResult']) => void): () => void {
    return this.transport.on('provider.signInResult', handler);
  }

  /** The registry of connectors that can be added. Fetched once, or `again`: a service's own log-in may have opened since. */
  async refreshCatalog(again = false): Promise<void> {
    if (!again && this.store.getSnapshot().catalog.length > 0) return;
    try {
      this.store.setCatalog(await this.transport.request('connector.catalog', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /** A toast from a screen that has nothing else to say it with. */
  notify(level: 'info' | 'warn' | 'error', message: string): void {
    this.store.toast(level, message);
  }

  setView(view: View): void {
    this.store.setView(view);
    if (view.kind === 'spend') void this.refreshSpend();
    if (view.kind === 'approvals') void this.refreshApprovals();
    if (view.kind === 'connectors') {
      void this.refreshConnectors();
      void this.refreshRepos();
      void this.refreshCatalog();
    }
    if (view.kind === 'routines') void this.refreshRoutines();
    if (view.kind === 'triggers') {
      void this.refreshTriggers();
      void this.refreshTriggerCatalog();
    }
    if (view.kind === 'skills') void this.refreshSkills();
    }

  setDrawer(drawer: Drawer): void {
    this.store.setDrawer(drawer);
  }

  /**
   * One round trip renders a whole thread.
   *
   * `thread.get` carries the steps and tool calls for every run, so there is no
   * `run.get` fan-out here and no window in which a `step.created` arrives with
   * nowhere to land. A long one comes with its newest part, and with everything
   * back to `reach` when a message further up was asked for.
   */
  async openThread(threadId: Id, reach?: Id): Promise<void> {
    /* Two asked for in a row: the last one is the one wanted, whichever answers first. */
    const asked = (this.#opening += 1);
    this.store.set({ threadLoading: true });
    try {
      const was = this.store.getSnapshot();
      /* Opened again while it is open (the connection came back): what was read further up stays. */
      const from = reach ?? (was.thread?.id === threadId ? was.messageIds[0] : undefined);
      const view = await this.transport.request('thread.get', { threadId, ...(from ? { reach: from } : {}) });
      if (asked === this.#opening) this.store.openThreadView(view);
    } catch (err) {
      if (asked !== this.#opening) return;
      this.store.set({ threadLoading: false });
      this.#fail(err);
    }
  }
  #opening = 0;

  /** Read the part of the open conversation before what is on screen. False: there is no more, or it couldn't be read. */
  async loadEarlier(): Promise<boolean> {
    const { thread, messageIds, earlier } = this.store.getSnapshot();
    const before = messageIds[0];
    if (!thread || !before || earlier === 0) return false;
    try {
      const view = await this.transport.request('thread.earlier', { threadId: thread.id, before });
      const now = this.store.getSnapshot();
      if (now.thread?.id !== thread.id || now.messageIds[0] !== before) return false;
      this.store.addEarlier(view);
      return view.messages.length > 0;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** Bring a message of the open conversation into view. */
  focusMessage(messageId: Id): void {
    this.store.set({ focusMessageId: messageId });
  }

  /** Open a conversation and bring one message into view (search results, history links). */
  async openThreadAt(threadId: Id, messageId: Id | null = null): Promise<void> {
    await this.openThread(threadId, messageId ?? undefined);
    if (messageId) this.store.set({ focusMessageId: messageId });
  }

  /** Open a bot's DM: its most recent thread, or a fresh one. */
  async openBot(botId: Id): Promise<void> {
    const state = this.store.getSnapshot();
    const channel = dmChannelFor(state, botId);
    if (!channel) return;
    await this.openChannel(channel.id, botId);
  }

  async openChannel(channelId: Id, botId?: Id): Promise<void> {
    try {
      const threads = await this.transport.request('thread.list', { channelId });
      const newest = [...threads].sort(
        (a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt),
      )[0];
      if (newest) {
        await this.openThread(newest.id);
        return;
      }
      const state = this.store.getSnapshot();
      const channel = state.channels.find((c) => c.id === channelId);
      /*
       * A thread has to be started by a bot that is in the channel.
       *
       * `thread.create` refuses any other bot, and falling back to the first
       * bot in the workspace was only ever safe while every channel was seeded
       * with everybody in it. Now that channels are made here, with a chosen
       * few in them, that fallback would fail on a channel the user just made.
       */
      const fallbackBot = botId ?? (channel ? channel.memberBotIds[0] : state.bots[0]?.id);
      if (!fallbackBot) return;
      const thread = await this.transport.request('thread.create', {
        channelId,
        botId: fallbackBot,
        ...startedIn(fallbackBot),
      });
      await this.openThread(thread.id);
    } catch (err) {
      this.#fail(err);
    }
  }

  /* ---------------- channels ---------------- */

  /**
   * Make a channel, and put it in the rail without asking for the workspace
   * again.
   *
   * The reply is put in at once rather than waiting for `channel.updated`,
   * which reaches every other window too, so the view can open on it.
   *
   * The failure comes back rather than being toasted, for the same reason the
   * routine form's does: "there is already a channel called #eng" is a sentence
   * about the field the user is looking at.
   */
  async createChannel(
    name: string,
    memberBotIds: Id[],
  ): Promise<{ ok: true; channel: Channel } | { ok: false; message: string }> {
    try {
      const channel = await this.transport.request('channel.create', { name, memberBotIds });
      this.store.putChannel(channel);
      this.store.setView({ kind: 'channel', channelId: channel.id });
      return { ok: true, channel };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * A team from a template (agent channels, step 9): its agents and its
   * channel in one call, then the channel's home. A fresh bootstrap, as
   * `createBot` does, so the new agents' DMs and presence are in the rail
   * before the home asks about them.
   *
   * Once `team.create` answers, the team exists: a failed bootstrap after it
   * is not a failure to make it. Saying so would put the choice back on
   * screen and a second click would make a second team, so the channel goes
   * in as it came and the bootstrap is tried again a moment later.
   */
  async createTeam(templateId: string, name?: string): Promise<{ ok: true; channel: Channel } | { ok: false; message: string }> {
    let channel: Channel;
    try {
      ({ channel } = await this.transport.request('team.create', { templateId, ...(name ? { name } : {}) }));
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    if (!(await this.#bootstrapOnce())) {
      globalThis.setTimeout(() => void this.#bootstrapOnce(), TEAM_REFRESH_RETRY_MS);
    }
    this.store.putChannel(channel);
    // One Enter from the team's first answer: its starter question, typed in.
    this.store.set({ askFocus: channel.id, askDraft: teamTemplate(templateId)?.starter ?? null });
    this.openChannelHome(channel.id);
    return { ok: true, channel };
  }

  /** A fresh bootstrap applied, or false when it could not be had. */
  async #bootstrapOnce(): Promise<boolean> {
    try {
      this.store.applyBootstrap(await this.transport.request('system.bootstrap', bootstrapParams()));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Change who is in a channel.
   *
   * This is the only thing that decides who can be reached with an `@mention`
   * there, and who a bot in it can hand work to, so it is worth being blunt in
   * the UI about what the checkbox does.
   */
  async setChannelMembers(channelId: Id, memberBotIds: Id[]): Promise<Channel | null> {
    try {
      const channel = await this.transport.request('channel.update', { channelId, memberBotIds });
      this.store.putChannel(channel);
      return channel;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** Who leads a channel's team: the channel home's "Make lead" (`channel.update { leadBotId }`). */
  async setChannelLead(channelId: Id, leadBotId: Id): Promise<Channel | null> {
    try {
      const channel = await this.transport.request('channel.update', { channelId, leadBotId });
      this.store.putChannel(channel);
      return channel;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * "Agents speak up" for a channel (agent channels, step 5): after an
   * answer, another member may offer to help with the next step.
   */
  async setChannelProactive(channelId: Id, proactive: boolean): Promise<Channel | null> {
    try {
      const channel = await this.transport.request('channel.update', { channelId, proactive });
      this.store.putChannel(channel);
      return channel;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * The channel home's "Daily summary" switch (step 10): a schedule on the
   * lead, weekdays at 9:00 in this window's zone, or none. The schedule itself
   * arrives by `routine.updated` / `routine.removed`, like any other.
   */
  async setChannelDigest(channelId: Id, on: boolean): Promise<Channel | null> {
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const channel = await this.transport.request('channel.setDigest', { channelId, on, ...(timezone ? { timezone } : {}) });
      this.store.putChannel(channel);
      return channel;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** A channel's home (agent channels, step 6): the rail and the palette open this, not its latest conversation. */
  openChannelHome(channelId: Id): void {
    this.store.setView({ kind: 'channel', channelId });
  }

  /**
   * The channel home's one read (steps 6-8). Quiet on failure: it is re-read
   * on every event the home and the team strip care about, and a toast per
   * event would be a flood; the caller keeps what it last had.
   */
  async channelOverview(channelId: Id): Promise<MethodResults['channel.overview'] | null> {
    try {
      return await this.transport.request('channel.overview', { channelId });
    } catch {
      return null;
    }
  }

  /** "What this team is for", from the channel home's header. */
  async setChannelPurpose(channelId: Id, purpose: string): Promise<Channel | null> {
    try {
      const channel = await this.transport.request('channel.update', { channelId, purpose });
      this.store.putChannel(channel);
      return channel;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** The person's edit of a channel's brief: the lists as they want them (`channel.setBrief`). */
  async setChannelBrief(channelId: Id, brief: MethodParams['channel.setBrief']['brief']): Promise<Channel | null> {
    try {
      const channel = await this.transport.request('channel.setBrief', { channelId, brief });
      this.store.putChannel(channel);
      return channel;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * "Ask the team" (the channel home): a new conversation in the channel,
   * with this as its first message and nobody named, so the channel picks
   * who answers (step 1). The thread has to be opened for somebody --
   * `thread.create` needs a member -- and that is the lead, who is also
   * the pick's last resort; the pick still decides who answers.
   */
  async askTeam(channelId: Id, body: string): Promise<boolean> {
    const state = this.store.getSnapshot();
    const channel = state.channels.find((c) => c.id === channelId);
    const members = (channel?.memberBotIds ?? []).filter((id) => state.bots.some((b) => b.id === id && !b.archived));
    const opener = channel?.leadBotId && members.includes(channel.leadBotId) ? channel.leadBotId : members[0];
    if (!opener || !body.trim()) return false;
    try {
      const thread = await this.transport.request('thread.create', { channelId, botId: opener, ...startedIn(opener) });
      await this.openThread(thread.id);
      await this.send(body);
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /**
   * Answer an agent's question in a conversation that may not be the open
   * one (the channel home, the "Waiting on you" tray): sent to that agent,
   * as the question card in the conversation would.
   */
  async answerIn(threadId: Id, body: string, botId: Id): Promise<boolean> {
    if (!body.trim()) return false;
    try {
      const { message, botMessage } = await this.transport.request('message.send', { threadId, body, botId });
      if (this.store.getSnapshot().thread?.id === threadId) {
        this.store.handle('message.created', { message });
        if (botMessage) this.store.handle('message.created', { message: botMessage });
      }
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** Every thread in a channel, newest activity first. Null means it failed. */
  async threadsIn(channelId: Id): Promise<Thread[] | null> {
    try {
      const threads = await this.transport.request('thread.list', { channelId });
      return [...threads].sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * The ids of a channel's threads, for the header's activity count.
   *
   * `threadsIn` without the toast: this runs in the background whenever a
   * channel is open, and a failure only means the count waits for the next
   * try -- nothing a person asked for went wrong.
   */
  async threadIdsIn(channelId: Id): Promise<Id[] | null> {
    try {
      const threads = await this.transport.request('thread.list', { channelId });
      return threads.map((t) => t.id);
    } catch {
      return null;
    }
  }

  /** Start a conversation in a channel, with one of its members. */
  async startThread(channelId: Id, botId: Id): Promise<void> {
    try {
      const thread = await this.transport.request('thread.create', { channelId, botId, ...startedIn(botId) });
      await this.openThread(thread.id);
    } catch (err) {
      this.#fail(err);
    }
  }

  async send(
    body: string,
    botId?: Id,
    attachments: InboundAttachment[] = [],
    effort?: Effort,
  ): Promise<void> {
    const state = this.store.getSnapshot();
    const thread = state.thread;
    // An attachment with no words is a message: dropping in a screenshot and
    // pressing send without typing is an ordinary thing to do.
    if (!thread || (!body.trim() && attachments.length === 0)) return;
    const params: MethodParams['message.send'] = { threadId: thread.id, body };
    if (botId) params.botId = botId;
    if (attachments.length > 0) params.attachments = attachments;
    if (effort) params.effort = effort;
    try {
      const { message, botMessage } = await this.transport.request('message.send', params);
      // Both bubbles come back in the response, so the pending bot bubble is on
      // screen without waiting for `message.created` to race it. The store
      // makes the id idempotent, so the event that follows is a no-op.
      this.store.handle('message.created', { message });
      // None for a "Not now" to an agent's offer: recorded, and nobody answers it.
      if (botMessage) this.store.handle('message.created', { message: botMessage });
    } catch (err) {
      this.#fail(err);
    }
  }

  async #loadRun(runId: Id): Promise<void> {
    try {
      this.store.putRunDetail(await this.transport.request('run.get', { runId }));
    } catch {
      // A trace that will not load is not worth a toast; the card says so.
    }
  }

  /**
   * Traces arrive with the thread, so opening a card normally costs nothing.
   * `run.get` is only a repair: a finished run whose trace is empty means this
   * client missed the steps, and re-reading is the cheapest way to be sure.
   */
  async toggleRun(runId: Id): Promise<void> {
    const wasOpen = this.store.getSnapshot().expandedRuns[runId] === true;
    this.store.toggleRun(runId);
    if (wasOpen) return;
    const state = this.store.getSnapshot();
    const detail = state.runDetails[runId];
    const run = detail?.run ?? state.runs.find((r) => r.id === runId);
    const settled = run ? run.status !== 'queued' && run.status !== 'running' : false;
    if (detail && (detail.steps.length > 0 || !settled)) return;
    await this.#loadRun(runId);
  }

  async resumeFromStep(runId: Id, stepId: Id, correction?: string): Promise<void> {
    try {
      const params: MethodParams['run.resumeFromStep'] = { runId, stepId };
      if (correction) params.correction = correction;
      await this.transport.request('run.resumeFromStep', params);
    } catch (err) {
      this.#fail(err);
    }
  }

  async interrupt(runId: Id): Promise<void> {
    try {
      await this.transport.request('run.interrupt', { runId });
    } catch (err) {
      this.#fail(err);
    }
  }

  /** What "Undo changes" would put back for a finished run. Null when the daemon cannot say (an older one). */
  async undoPlan(runId: Id): Promise<MethodResults['run.undoPlan'] | null> {
    try {
      return await this.transport.request('run.undoPlan', { runId });
    } catch {
      return null;
    }
  }

  /** Put back the files a finished run changed. The daemon says what it did in a notice. */
  async undoRun(runId: Id): Promise<MethodResults['run.undo'] | null> {
    try {
      return await this.transport.request('run.undo', { runId });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async decide(
    approvalId: Id,
    decision: 'approve_once' | 'approve_for_session' | 'deny',
    feedback?: string,
    choice?: 'turn_on',
  ): Promise<boolean> {
    try {
      const params: MethodParams['approval.decide'] = { approvalId, decision };
      if (feedback) params.feedback = feedback;
      if (choice) params.choice = choice;
      await this.transport.request('approval.decide', params);
      await this.refreshApprovals();
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async updateBot(botId: Id, patch: MethodParams['bot.update']['patch']): Promise<void> {
    try {
      const bot = await this.transport.request('bot.update', { botId, patch });
      this.store.handle('bot.updated', { bot });
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * `MethodParams` rather than a hand-written shape.
   *
   * The local shape omitted `skillIds` and `connectorIds`, so the create screen
   * could not have offered them even once the daemon started honouring them --
   * two type declarations of the same call is how a field goes missing in the
   * first place.
   */
  async createBot(spec: MethodParams['bot.create'], opts: { open?: boolean } = {}): Promise<Bot | null> {
    try {
      const bot = await this.transport.request('bot.create', spec);
      const b = await this.transport.request('system.bootstrap', bootstrapParams());
      this.store.applyBootstrap(b);
      // `open: false` for a caller with something to do before the conversation shows (FirstBot's chat intro).
      if (opts.open !== false) await this.openBot(bot.id);
      return bot;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * Delete a bot.
   *
   * `bot.archive` releases the bot's live engine sessions server-side before
   * flagging it archived, so a bot removed from the rail stops mid-thought
   * rather than continuing to run somewhere nobody can see it. The row is
   * flagged rather than dropped -- same as a thread that gets archived -- so
   * its history stays readable if anyone ever needs to look.
   *
   * If its own DM was the thread on screen, this backs the view out to the
   * first-bot screen rather than leaving the page attached to a bot that no
   * longer answers.
   */
  async archiveBot(botId: Id): Promise<void> {
    try {
      await this.transport.request('bot.archive', { botId });
      const state = this.store.getSnapshot();
      const bot = state.bots.find((b) => b.id === botId);
      if (bot) this.store.handle('bot.updated', { bot: { ...bot, archived: true } });
      if (activeBotId(state) === botId) this.store.setView({ kind: 'home' });
    } catch (err) {
      this.#fail(err);
    }
  }

  /** Delete an agent or a team, and everything it holds. Null when it is done; else why not. */
  async deleteData(target: DataTarget): Promise<string | null> {
    try {
      await this.transport.request('data.delete', target);
    } catch (err) {
      return (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
    }
    const state = this.store.getSnapshot();
    const bot = target.botId ? state.bots.find((b) => b.id === target.botId) : undefined;
    const channel = target.channelId ? state.channels.find((c) => c.id === target.channelId) : undefined;
    if (bot) this.store.handle('bot.updated', { bot: { ...bot, archived: true } });
    if (channel) this.store.putChannel({ ...channel, archived: true });
    const { view, thread } = this.store.getSnapshot();
    if ((bot && activeBotId(state) === bot.id) || (channel && ((view.kind === 'channel' && view.channelId === channel.id) || (view.kind === 'thread' && thread?.channelId === channel.id)))) this.store.setView({ kind: 'home' });
    return null;
  }

  /**
   * Delete a channel.
   *
   * Mirrors `archiveBot`: the daemon closes every member's live session on
   * every thread in the channel before flagging it, then sends
   * `channel.updated`; this client patches its own copy at once anyway, the
   * same way `createChannel`/`setChannelMembers` do, so the view moves off it
   * without waiting.
   */
  async deleteChannel(channelId: Id): Promise<void> {
    try {
      await this.transport.request('channel.archive', { channelId });
      const state = this.store.getSnapshot();
      const channel = state.channels.find((c) => c.id === channelId);
      if (channel) this.store.putChannel({ ...channel, archived: true });
      const onIt =
        (state.view.kind === 'channel' && state.view.channelId === channelId) ||
        (state.view.kind === 'thread' && state.thread?.channelId === channelId);
      if (onIt) this.store.setView({ kind: 'home' });
    } catch (err) {
      this.#fail(err);
    }
  }

  async saveRoutineFromThread(threadId: Id, name: string): Promise<void> {
    try {
      const routine = await this.transport.request('routine.saveFromThread', {
        threadId,
        name,
        timezone: localTimeZone(),
      });
      this.store.handle('routine.updated', { routine });
      this.store.setView({ kind: 'routines' });
      this.store.setDrawer({ kind: 'routine', routineId: routine.id });
      this.store.toast(
        'info',
        routine.scheduleCron
          ? `Saved "${routine.name}".`
          : `Saved "${routine.name}". It has no schedule yet, so it runs only when you run it.`,
      );
    } catch (err) {
      this.#fail(err);
    }
  }

  /** `patch` may include `botId`: a routine can be moved to another bot. */
  async updateRoutine(
    routineId: Id,
    patch: Partial<Omit<Routine, 'id'>>,
  ): Promise<Routine | null> {
    try {
      const routine = await this.transport.request('routine.update', { routineId, patch });
      this.store.handle('routine.updated', { routine });
      return routine;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async runRoutine(routineId: Id): Promise<boolean> {
    try {
      await this.transport.request('routine.run', { routineId });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** Run a missed routine once, attended. The daemon resolves the miss. */
  async catchUpRoutine(missId: Id): Promise<boolean> {
    try {
      await this.transport.request('routine.catchUp', { missId });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async dismissMissedRoutine(missId: Id): Promise<boolean> {
    try {
      await this.transport.request('routine.dismissMissed', { missId });
      this.store.set({
        missedRoutines: this.store.getSnapshot().missedRoutines.filter((m) => m.id !== missId),
      });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async removeRoutine(routineId: Id): Promise<boolean> {
    try {
      await this.transport.request('routine.remove', { routineId });
      const routines = await this.transport.request('routine.list', {});
      this.store.setRoutines(routines);
      this.store.setDrawer(null);
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** Write a routine from scratch. No source thread needed. */
  async createRoutine(spec: {
    botId: Id;
    name: string;
    instructionMd: string;
    scheduleCron: string | null;
    enabled: boolean;
    /** A workflow's steps, for a routine whose step needs its own approval policy (a template's schedule). */
    steps?: MethodParams['routine.create']['steps'];
  }): Promise<{ ok: true; routine: Routine } | { ok: false; message: string }> {
    try {
      let routine = await this.transport.request('routine.create', {
        botId: spec.botId,
        name: spec.name,
        instructionMd: spec.instructionMd,
        scheduleCron: spec.scheduleCron,
        timezone: localTimeZone(),
        ...(spec.steps ? { steps: spec.steps } : {}),
      });
      // A routine is born enabled, which is what someone writing one almost
      // always wants. Turning it off at birth is the rare case, and costs the
      // one extra call rather than a field on the create method.
      if (!spec.enabled) {
        routine = await this.transport.request('routine.update', {
          routineId: routine.id,
          patch: { enabled: false },
        });
      }
      this.store.handle('routine.updated', { routine });
      this.store.toast('info', `“${routine.name}” created.`);
      return { ok: true, routine };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, message };
    }
  }

  /**
   * Add a connector and hand back what the daemon made of it.
   *
   * `connector.add` runs its own test before it answers, so the returned row
   * already carries the verdict. The add form shows that verdict inline
   * instead of dropping a row into a list and leaving the user to wonder.
   */
  async addConnector(
    kind: string,
    config: Record<string, unknown>,
    secrets: Record<string, string>,
    label?: string,
  ): Promise<Connector | null> {
    try {
      const params: MethodParams['connector.add'] = { kind, config, secrets };
      if (label) params.label = label;
      const connector = await this.transport.request('connector.add', params);
      this.store.handle('connector.updated', { connector });
      return connector;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async updateConnector(
    connectorId: Id,
    patch: { label?: string; config?: Record<string, unknown>; secrets?: Record<string, string> },
  ): Promise<Connector | null> {
    try {
      const connector = await this.transport.request('connector.update', { connectorId, ...patch });
      this.store.handle('connector.updated', { connector });
      return connector;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async removeConnector(connectorId: Id): Promise<boolean> {
    try {
      await this.transport.request('connector.remove', { connectorId });
      await this.refreshConnectors();
      const drawer = this.store.getSnapshot().drawer;
      if (drawer?.kind === 'connector' && drawer.connectorId === connectorId) {
        this.store.setDrawer(null);
      }
      // A removed connector is detached from every bot that named it, so the
      // bots on screen are now stale.
      const b = await this.transport.request('system.bootstrap', bootstrapParams());
      this.store.set({ bots: b.bots });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /* ---------------- repositories ---------------- */

  async refreshRepos(): Promise<void> {
    try {
      this.store.setRepos(await this.transport.request('repo.list', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Add a repository. The clone runs on after this returns.
   *
   * The daemon answers as soon as the row exists — a cold clone takes longer
   * than anyone will hold a screen for — and pushes `repo.updated` when it
   * finishes or fails. So the caller gets a `pending` row to render, not a
   * spinner that might never end.
   */
  async addRepo(input: MethodParams['repo.add']): Promise<Repo | null> {
    try {
      const repo = await this.transport.request('repo.add', input);
      this.store.handle('repo.updated', { repo });
      return repo;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** The Home screen's data. Null (and a toast) when the daemon cannot answer. */
  /**
   * Which runs are going right now, in every thread.
   *
   * `run.updated` keeps this current once the window is open, but a run that
   * started before it opened -- or while it was disconnected -- sends nothing
   * until it next changes, and Lob's eyes would sit still over an agent that
   * is mid-task. So read the list once at boot, from the same call Home makes
   * (`working` is the daemon's `runs.active()`). Quiet on failure: an older
   * daemon without it leaves the live marks to the events, which is where they were.
   */
  async refreshLiveRuns(): Promise<void> {
    try {
      const o = await this.transport.request('home.overview', {});
      const s = this.store.getSnapshot();
      const next = seedRuns(s.liveRuns, o.working.map((w) => w.run));
      if (next !== s.liveRuns) this.store.set({ liveRuns: next });
    } catch {
      /* the events will fill it in */
    }
  }

  /**
   * Suggestions waiting on a Keep, per agent. Read with the boot so Home can
   * draw Needs you whole the first time (UX 1); re-read on
   * `improvements.updated`. Labs learning off, or an older daemon: none.
   */
  async refreshImprovementCounts(): Promise<void> {
    if (this.store.getSnapshot().workspace?.labsLearning === false) {
      this.store.set({ improvementCounts: {} });
      return;
    }
    try {
      const c = await this.transport.request('improvements.counts', {});
      this.store.set({ improvementCounts: c.byBot });
    } catch {
      this.store.set({ improvementCounts: {} });
    }
  }

  async homeOverview(): Promise<MethodResults['home.overview'] | null> {
    try {
      return await this.transport.request('home.overview', {});
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * One request whose failure is a toast and a null.
   *
   * For the Runs and Tables views, which own their data rather than keeping
   * it in the store: a timeline or a table is read when it is on screen and
   * nowhere else, so holding it here would only be a second copy to go stale.
   */
  /**
   * Speed and memory for Settings › Updates (core perf.ts). Null, quietly,
   * when the daemon cannot say or answers with something else (a demo).
   */
  async perfSnapshot(): Promise<PerfSnapshot | null> {
    try {
      const s = await this.transport.request('perf.snapshot', {});
      return s && typeof s === 'object' && 'startup' in s && 'memory' in s ? s : null;
    } catch {
      return null;
    }
  }

  async ask<M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M] | null> {
    try {
      return await this.transport.request(method, params);
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * A design's size, palette and options (canvas D2-D4); null for a file
   * that is not a design. Quiet on failure: the canvas then shows the file as
   * the web page it also is, which is never wrong, only less.
   */
  async designInfo(artifactId: Id): Promise<MethodResults['artifact.design']> {
    try {
      return await this.transport.request('artifact.design', { artifactId });
    } catch {
      return null;
    }
  }

  /**
   * A media link, fetched by the daemon for a canvas preview. The reason it
   * failed comes back rather than going to a toast: the canvas tab shows it
   * beside the address and the way out (lib/links.ts).
   */
  async previewMedia(url: string): Promise<MethodResults['media.preview'] | { error: string }> {
    try {
      return await this.transport.request('media.preview', { url });
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'That link could not be shown here.' };
    }
  }

  /* ---------------------------------------------------------------- */
  /* Saved logins (core logins.ts). The password goes in on submit and   */
  /* save, and comes back only from `revealLogin`, which nothing keeps.  */
  /* ---------------------------------------------------------------- */

  /** Null when the daemon keeps no logins (an older one). */
  async listLogins(): Promise<MethodResults['login.list'] | null> {
    try {
      return await this.transport.request('login.list', {});
    } catch {
      return null;
    }
  }

  /** Saved, or the daemon's sentence about why not. */
  async saveLogin(input: MethodParams['login.save']): Promise<{ ok: true; login: MethodResults['login.save'] } | { ok: false; message: string }> {
    try {
      return { ok: true, login: await this.transport.request('login.save', input) };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async removeLogin(id: string): Promise<boolean> {
    try {
      await this.transport.request('login.remove', { id });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** The saved password, for Reveal and Copy. The caller shows it and forgets it. */
  async revealLogin(id: string): Promise<string | null> {
    try {
      return (await this.transport.request('login.reveal', { id })).password;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** Agents' requests for a login still waiting. Quiet when the daemon is older. */
  async loginRequests(): Promise<MethodResults['login.requests']> {
    try {
      return await this.transport.request('login.requests', {});
    } catch {
      return [];
    }
  }

  /** The secure form, sent. The password goes to the daemon's vault in this call and is not kept here. */
  async submitLogin(input: MethodParams['login.submit']): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      await this.transport.request('login.submit', input);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async skipLogin(requestId: string): Promise<boolean> {
    try {
      return (await this.transport.request('login.skip', { requestId })).ok;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Keys, cards and bank accounts (core credentials.ts). Values go in  */
  /* on save and submit, and come back only from the reveal calls,      */
  /* which nothing keeps.                                                */
  /* ---------------------------------------------------------------- */

  /** A list, or null when the daemon keeps none (an older one). */
  async listCredentials<M extends 'secret.list' | 'card.list' | 'bank.list'>(method: M): Promise<MethodResults[M] | null> {
    try {
      return await this.transport.request(method, {} as MethodParams[M]);
    } catch {
      return null;
    }
  }

  /** Saved, or the daemon's sentence about why not. */
  async saveCredential<M extends 'secret.save' | 'card.save' | 'bank.save'>(
    method: M,
    input: MethodParams[M],
  ): Promise<{ ok: true; saved: MethodResults[M] } | { ok: false; message: string }> {
    try {
      return { ok: true, saved: await this.transport.request(method, input) };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async removeCredential(method: 'secret.remove' | 'card.remove' | 'bank.remove', id: string): Promise<boolean> {
    try {
      await this.transport.request(method, { id });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** A saved value, for Reveal. The caller shows it and forgets it. The daemon answers its owner only. */
  async revealCredential<M extends 'secret.reveal' | 'card.reveal' | 'bank.reveal'>(
    method: M,
    id: string,
  ): Promise<{ ok: true; value: MethodResults[M] } | { ok: false; message: string }> {
    try {
      return { ok: true, value: await this.transport.request(method, { id } as MethodParams[M]) };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Agents' requests for a key, a card or an account still waiting. Quiet when the daemon is older. */
  async secureRequests(): Promise<MethodResults['secure.requests']> {
    try {
      return await this.transport.request('secure.requests', {});
    } catch {
      return [];
    }
  }

  /** The secure form, sent. The value goes to the daemon's vault in this call and is not kept here. */
  async submitSecure(input: MethodParams['secure.submit']): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      await this.transport.request('secure.submit', input);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async skipSecure(requestId: string): Promise<boolean> {
    try {
      return (await this.transport.request('secure.skip', { requestId })).ok;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** The security code for one checkout fill, sent just before Approve. Held by the daemon in memory for that fill. */
  async holdCvc(approvalId: string, cvc: string): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      await this.transport.request('secure.cvc', { approvalId, cvc });
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Hear one daemon event while a view is on screen. Returns the way to stop. */
  listen<E extends EventName>(event: E, handler: (data: EventPayloads[E]) => void): () => void {
    return this.transport.on(event, handler);
  }

  /** The library, grouped into versions. */
  async library(params: MethodParams['artifact.list']): Promise<MethodResults['artifact.list'] | null> {
    try {
      return await this.transport.request('artifact.list', params);
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /*
   * Signing in to connectors from the app. See server/connectors/signIn.ts.
   */
  #signInOptions: Promise<MethodResults['connector.signInOptions']> | null = null;

  /** Which one-click sign-ins are on offer. Asked once per window; a failure asks again next time. */
  signInOptions(): Promise<MethodResults['connector.signInOptions']> {
    this.#signInOptions ??= this.transport.request('connector.signInOptions', {}).catch(() => {
      this.#signInOptions = null;
      return { providers: [], relay: null };
    });
    return this.#signInOptions;
  }

  async signInStart(params: MethodParams['connector.signIn']): Promise<MethodResults['connector.signIn'] | null> {
    try {
      return await this.transport.request('connector.signIn', params);
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  signInCancel(claimId: string): void {
    void this.transport.request('connector.signInCancel', { claimId }).catch(() => undefined);
  }

  /** How a sign-in ended, for the drawer that started it. */
  onSignInResult(handler: (result: EventPayloads['connector.signInResult']) => void): () => void {
    return this.transport.on('connector.signInResult', handler);
  }

  async connectorFromGhCli(connectorId?: Id): Promise<Connector | null> {
    try {
      return await this.transport.request('connector.fromGhCli', connectorId ? { connectorId } : {});
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** "Sign in to a website" on a bot's own built-in browser. */
  async botBrowserSignIn(botId: Id, url: string): Promise<boolean> {
    try {
      await this.transport.request('bot.browserSignIn', { botId, url });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /*
   * A thread's branch. Each returns null (with a toast) when the daemon says
   * no -- the reason is the person's to read, it is written for them.
   */
  async repoChanges(threadId: Id, repoId?: Id): Promise<MethodResults['repo.changes'] | undefined> {
    try {
      return await this.transport.request('repo.changes', { threadId, ...(repoId ? { repoId } : {}) });
    } catch (err) {
      this.#fail(err);
      return undefined;
    }
  }

  /**
   * The canvas's Code tab reads. Not toasted: a file that cannot be shown is
   * said where the file would have been, so the failure comes back as the
   * daemon's sentence for the tab to put there.
   */
  async repoRead<M extends 'repo.branches' | 'repo.tree' | 'repo.file' | 'repo.grep'>(
    method: M,
    params: MethodParams[M],
  ): Promise<{ ok: true; value: MethodResults[M] } | { ok: false; error: string }> {
    try {
      return { ok: true, value: await this.transport.request(method, params) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async repoCommit(threadId: Id, repoId: Id, message: string): Promise<MethodResults['repo.commit'] | null> {
    try {
      return await this.transport.request('repo.commit', { threadId, repoId, message });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async repoPush(threadId: Id, repoId: Id): Promise<MethodResults['repo.push'] | null> {
    try {
      return await this.transport.request('repo.push', { threadId, repoId });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async repoMerge(threadId: Id, repoId: Id): Promise<MethodResults['repo.merge'] | null> {
    try {
      return await this.transport.request('repo.merge', { threadId, repoId });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async openPullRequest(params: MethodParams['repo.openPullRequest']): Promise<MethodResults['repo.openPullRequest'] | null> {
    try {
      return await this.transport.request('repo.openPullRequest', params);
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * Open a bot's conversation with a message ready to send -- a starter from
   * Home, say. Ready, not sent: the person sees what the bot will be asked.
   */
  async openBotWith(botId: Id, text: string): Promise<void> {
    /* After, so the message box that is open now doesn't keep the words for its own conversation. */
    await this.openBot(botId);
    queueComposerFill(text);
  }

  /** A Word file of some Markdown, as bytes and a file name. Null (and a toast) on failure. */
  async wordDocument(markdown: string, title?: string, author?: string): Promise<{ name: string; data: Uint8Array } | null> {
    try {
      const out = await this.transport.request('document.docx', {
        markdown,
        ...(title ? { title } : {}),
        ...(author ? { author } : {}),
      });
      const bin = atob(out.base64);
      const data = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) data[i] = bin.charCodeAt(i);
      return { name: out.name, data };
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** Ask a remote what it is before adding it. Failures come back, not toasted. */
  async probeRepo(
    input: MethodParams['repo.probe'],
  ): Promise<MethodResults['repo.probe'] | { reachable: false; needsAuth: false; defaultBranch: null; message: string }> {
    try {
      return await this.transport.request('repo.probe', input);
    } catch (err) {
      return {
        reachable: false,
        needsAuth: false,
        defaultBranch: null,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Read a folder's own git config, so a one-click "choose a folder" flow
   * never asks anyone to go find and paste in the URL and branch by hand.
   *
   * The failure comes back rather than being toasted: it names exactly what
   * was wrong with the folder that was picked (no origin, or not https), and
   * that sentence belongs next to the picker button, not in a corner toast.
   */
  async detectLocalRepo(
    path: string,
  ): Promise<
    | {
        ok: true;
        kind: 'clone' | 'local' | 'plain';
        name: string;
        remoteUrl: string;
        defaultBranch: string;
        fileCount?: number;
      }
    | { ok: false; message: string }
  > {
    try {
      const detected = await this.transport.request('repo.detectLocal', { path });
      return { ok: true, ...detected };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Make a plain folder into one a bot can work in.
   *
   * Separate from `detectLocalRepo` because it WRITES: `git init` and a first
   * commit, in a directory the person owns. That is not something to do while
   * they are still deciding, so detection reports and this acts, and nothing
   * in between happens without a click.
   */
  async initRepoFolder(
    path: string,
  ): Promise<
    { ok: true; name: string; remoteUrl: string; defaultBranch: string } | { ok: false; message: string }
  > {
    try {
      const out = await this.transport.request('repo.initFolder', { path });
      return { ok: true, ...out };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async refreshRepo(repoId: Id): Promise<boolean> {
    try {
      const repo = await this.transport.request('repo.refresh', { repoId });
      this.store.handle('repo.updated', { repo });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async removeRepo(repoId: Id): Promise<boolean> {
    try {
      await this.transport.request('repo.remove', { repoId });
      await this.refreshRepos();
      // Removing a repository unbinds every bot that used it, so the bots on
      // screen are stale in exactly the way a removed skill leaves them.
      const b = await this.transport.request('system.bootstrap', bootstrapParams());
      this.store.set({ bots: b.bots });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /* ---------------- skills ---------------- */

  async refreshSkills(): Promise<void> {
    try {
      this.store.setSkills(await this.transport.request('skill.list', {}));
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Distil the thread into a skill a bot reads on every future turn.
   *
   * Mirrors `saveRoutineFromThread` in shape, and differs in destination on
   * purpose: it opens the new skill in the Store rather than Routines, and the toast
   * says what a routine's never has to — that the description is empty and
   * the skill will not fire for anyone until it is written, because that
   * line is the one thing distillation cannot infer from a transcript.
   */
  async saveSkillFromThread(threadId: Id, name: string): Promise<void> {
    try {
      const skill = await this.transport.request('skill.saveFromThread', { threadId, name });
      this.store.handle('skill.updated', { skill });
      this.store.openApps({ filter: 'skills', page: { kind: 'skill', skillId: skill.id } });
      this.store.toast(
        'info',
        `Saved "${skill.title}". Give it a description before it will fire for any agent.`,
      );
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Decline the offer to save this thread as a skill.
   *
   * Nothing is shown in acknowledgement. A toast here would be a second
   * interruption to confirm the person had dismissed the first, and the card
   * vanishing is already the whole answer.
   */
  async dismissSkillHint(threadId: Id): Promise<void> {
    try {
      const thread = await this.transport.request('thread.dismissSkillHint', { threadId });
      this.store.handle('thread.updated', { thread });
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Add a skill from the text of a SKILL.md.
   *
   * Returns the warnings the parser produced rather than swallowing them: a
   * skill with no description installs fine and then never fires, and the only
   * moment that is worth saying is the moment it is added.
   */
  async addSkill(
    text: string,
    opts: { sourcePath?: string; slugHint?: string } = {},
  ): Promise<{ skill: Skill; replaced: boolean; warnings: string[] } | null> {
    try {
      const params: MethodParams['skill.add'] = { text };
      if (opts.sourcePath) params.sourcePath = opts.sourcePath;
      if (opts.slugHint) params.slugHint = opts.slugHint;
      const result = await this.transport.request('skill.add', params);
      this.store.handle('skill.updated', { skill: result.skill });
      return result;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /** The starter skills that ship with the app. Null on failure, which is toasted. */
  async skillLibrary(): Promise<MethodResults['skill.library'] | null> {
    try {
      return await this.transport.request('skill.library', {});
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * Add one starter from the library. Idempotent on the daemon, so a double
   * click cannot install twice; the skill lands in the store either way.
   */
  async addSkillFromLibrary(slug: string): Promise<Skill | null> {
    try {
      const { skill } = await this.transport.request('skill.addFromLibrary', { slug });
      this.store.handle('skill.updated', { skill });
      return skill;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async removeSkill(skillId: Id): Promise<boolean> {
    try {
      await this.transport.request('skill.remove', { skillId });
      await this.refreshSkills();
      // Removing a skill unbinds it from every bot that named it, so the bots
      // held on screen are now stale in exactly the way a stale connector was.
      const b = await this.transport.request('system.bootstrap', bootstrapParams());
      this.store.set({ bots: b.bots });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async renameSkill(skillId: Id, slug: string, title: string): Promise<boolean> {
    try {
      const skill = await this.transport.request('skill.rename', { skillId, slug, title });
      this.store.handle('skill.updated', { skill });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /**
   * Change what a skill says. M2.4.
   *
   * Only the fields the caller passed reach the daemon, which is why this takes
   * a patch rather than a whole skill: sending every field would make an editor
   * that only touches the body also rewrite the description, the version and the
   * tags with whatever it happened to be holding.
   */
  async updateSkill(
    skillId: Id,
    patch: Omit<MethodParams['skill.update'], 'skillId'>,
  ): Promise<boolean> {
    try {
      const skill = await this.transport.request('skill.update', { skillId, ...patch });
      this.store.handle('skill.updated', { skill });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** The SKILL.md back out again, so a skill can leave for another agent. */
  async exportSkill(skillId: Id): Promise<{ filename: string; text: string } | null> {
    try {
      return await this.transport.request('skill.export', { skillId });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * Check a connector.
   *
   * `deep` is the one a person pressed a button for: the daemon starts the
   * server and asks it what it has, so the tools that come back are the
   * server's own rather than the catalogue's examples. It costs a spawn and
   * sometimes an npx download, so the caller has to ask for it.
   */
  async testConnector(
    connectorId: Id,
    opts: { deep?: boolean } = {},
  ): Promise<{ ok: boolean; message: string; tools?: string[] } | null> {
    try {
      const params: MethodParams['connector.test'] = { connectorId };
      if (opts.deep) params.deep = true;
      return await this.transport.request('connector.test', params);
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * Save one workspace field.
   *
   * No toast: settings saves on blur, and a toast for every field you tab out
   * of is noise. The field says "Saved" beside its own label instead.
   */
  /**
   * The memory a bot would be sent on its next turn, verbatim. Reads what is
   * saved, not an unsaved draft -- the same thing the next run would read.
   */
  async memoryPreview(botId: Id): Promise<MethodResults['bot.memoryPreview'] | null> {
    try {
      return await this.transport.request('bot.memoryPreview', { botId });
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  async updateWorkspace(
    patch: Partial<Pick<Workspace, 'name' | 'knowledgeMd' | 'memoryBudgetChars' | 'logo' | 'billTo' | 'historyRetentionDays' | 'astacRunsDays' | 'routeWithModel' | 'labsDesktop' | 'desktopApps' | 'labsPayments' | 'labsLearning' | 'labsLearningImprovements' | 'labsLearningAutonomy' | 'modelRouting'>>,
  ): Promise<boolean> {
    try {
      const workspace = await this.transport.request('workspace.update', { patch });
      this.store.set({ workspace });
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /* ---------------- bots files ---------------- */

  /**
   * This workspace's bots as a bots file, saved where the person chooses.
   * Null on failure, which is toasted; false when they cancelled the save.
   */
  async exportPack(params: MethodParams['pack.export']): Promise<{ filename: string; items: number } | false | null> {
    try {
      const file = await this.transport.request('pack.export', params);
      const saved = await saveBytesAs(file.filename, new TextEncoder().encode(file.text), 'application/json');
      return saved ? { filename: file.filename, items: file.items } : false;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /**
   * What importing this file would do. Not toasted: a file that is not a bots
   * file is said beside the button that picked it.
   */
  async previewPack(text: string): Promise<{ ok: true; summary: PackImportSummary } | { ok: false; problem: string }> {
    try {
      return { ok: true, summary: await this.transport.request('pack.preview', { text }) };
    } catch (err) {
      return { ok: false, problem: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Import a bots file, with the suggestions the person said yes to. */
  async importPack(text: string, accept: string[]): Promise<PackImportSummary | null> {
    try {
      const summary = await this.transport.request('pack.import', { text, accept });
      // An import touches bots, their DMs, skills, routines, connectors and
      // the knowledge page at once, so read them back together rather than
      // trusting a trickle of events to have covered all of it.
      const b = await this.transport.request('system.bootstrap', bootstrapParams());
      this.store.handle('presence.updated', { presence: b.presence });
      this.store.set({
        bots: b.bots,
        channels: b.channels,
        connectors: b.connectors,
        skills: b.skills,
        routines: b.routines,
        workspace: b.workspace,
      });
      return summary;
    } catch (err) {
      this.#fail(err);
      return null;
    }
  }

  /* ---------------- shared workspaces ---------------- */

  /** What the daemon last knew. Makes no network call; an older daemon leaves it empty. */
  /**
   * Who this computer is logged in as. `refresh` lets the daemon ask
   * lobstack.ai again if its last answer is stale or was offline -- which is
   * what a reconnect is for.
   */
  async refreshAccount(): Promise<void> {
    try {
      this.store.set({ account: await this.transport.request('account.get', { refresh: true }) });
    } catch {
      /* a daemon from before accounts: nothing to say */
    }
  }

  /** Settings › Devices. Never throws: an old daemon reads as unavailable. */
  async listDevices(): Promise<DevicesList> {
    try {
      return await this.transport.request('devices.list', {});
    } catch {
      return { status: 'unavailable', devices: [] };
    }
  }

  async renameDevice(id: string, name: string): Promise<{ ok: true; device: DeviceView } | { ok: false; message: string }> {
    try {
      return { ok: true, device: (await this.transport.request('devices.rename', { id, name })).device };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Log a device out. This computer's own is Log Out, and says so in `signedOut`. */
  async revokeDevice(id: string): Promise<{ ok: true; signedOut: boolean } | { ok: false; message: string }> {
    try {
      const r = await this.transport.request('devices.revoke', { id });
      if (r.signedOut) {
        this.store.setEngineSignIn(IDLE);
        // The daemon swapped to a keyless engine (or will); the gate follows.
        await this.testProvider();
      }
      return { ok: true, signedOut: r.signedOut };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async refreshSharing(): Promise<void> {
    try {
      this.store.set({ sharing: await this.transport.request('share.status', {}) });
    } catch {
      /* a daemon from before sharing: nothing shared, nothing to say */
    }
  }

  openShareDialog(open: boolean): void {
    this.store.set({ shareDialog: open });
  }

  openSharedHistory(target: { itemId: string; name: string } | null): void {
    this.store.set({ sharedHistory: target });
  }

  /** The teams this person can share with. The error is the sentence to show. */
  async sharedTeams(): Promise<{ ok: true; teams: SharedTeam[] } | { ok: false; message: string }> {
    try {
      return { ok: true, teams: (await this.transport.request('share.teams', {})).teams };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** "Shared with you". Empty when not signed in or offline: the list is an offer, not a status. */
  async sharedAvailable(): Promise<SharedAvailable[]> {
    if (!this.store.getSnapshot().sharing.signedIn) return [];
    try {
      return (await this.transport.request('share.available', {})).workspaces;
    } catch {
      return [];
    }
  }

  async startSharing(teamId: string, invite: string[]): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      const sharing = await this.transport.request('share.start', { teamId, invite });
      this.store.set({ sharing });
      await this.refreshWorkspaces();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Add a shared workspace here and open it. */
  async addShared(sharedId: string, name: string): Promise<boolean> {
    try {
      await this.#adopt(await this.transport.request('share.add', { sharedId }));
      this.store.toast('info', `${name} is here. Your sign-ins and conversations stay on this computer.`);
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  async #sharing(call: () => Promise<SharingView>): Promise<boolean> {
    try {
      this.store.set({ sharing: await call() });
      return true;
    } catch (err) {
      this.#fail(err);
      await this.refreshSharing();
      return false;
    }
  }

  syncShared(): Promise<boolean> {
    return this.#sharing(() => this.transport.request('share.sync', {}));
  }

  answerSuggestion(suggestionId: string, accept: boolean): Promise<boolean> {
    return this.#sharing(() => this.transport.request('share.answer', { suggestionId, accept }));
  }

  resolveConflict(itemId: string, choice: 'theirs' | 'mine' | 'both'): Promise<boolean> {
    return this.#sharing(() => this.transport.request('share.resolve', { itemId, choice }));
  }

  async sharedHistory(itemId: string): Promise<{ ok: true; versions: SharedVersion[] } | { ok: false; message: string }> {
    try {
      return { ok: true, versions: (await this.transport.request('share.history', { itemId })).versions };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  restoreShared(itemId: string, version: number): Promise<boolean> {
    return this.#sharing(() => this.transport.request('share.restore', { itemId, version }));
  }

  async sharedMembers(): Promise<{ ok: true; members: SharedMembers } | { ok: false; message: string }> {
    try {
      return { ok: true, members: await this.transport.request('share.members', {}) };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async inviteToShared(
    email: string,
    role: 'admin' | 'member' | 'viewer',
  ): Promise<{ ok: true; emailDelivered: boolean } | { ok: false; message: string }> {
    try {
      const out = await this.transport.request('share.invite', { email, role });
      return { ok: true, emailDelivered: out.emailDelivered };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async leaveShared(): Promise<boolean> {
    const ok = await this.#sharing(() => this.transport.request('share.leave', {}));
    if (ok) await this.refreshWorkspaces();
    return ok;
  }

  async stopSharing(): Promise<boolean> {
    const ok = await this.#sharing(() => this.transport.request('share.stop', {}));
    if (ok) await this.refreshWorkspaces();
    return ok;
  }

  /* ---------------- workspaces ---------------- */

  /**
   * Apply a switch: drop the old workspace, adopt the new one, land somewhere.
   *
   * `WorkspaceSwitch` carries a whole `Bootstrap` precisely so this can be one
   * assignment. Applying it field by field would leave a frame in which one
   * workspace's bots were on screen beside another's channels.
   */
  async #adopt(result: WorkspaceSwitch): Promise<void> {
    const was = this.store.getSnapshot().activeWorkspaceId;
    /* A conversation still being read belongs to the workspace being left. */
    this.#opening += 1;
    this.store.forgetWorkspaceContents();
    this.store.applyBootstrap(result.bootstrap);
    this.#applyUiMode(was);
    await Promise.all([this.refreshApprovals(), this.refreshSpend(), this.refreshProvider(), this.refreshSharing()]);

    // Another workspace opens on its own Home, like launch does.
    this.store.setView(this.store.getSnapshot().bots.length > 0 ? { kind: 'home' } : { kind: 'first_bot', landing: true });
  }

  /**
   * Simple or advanced, for the workspace now open (lib/uiMode.ts).
   *
   * Decided here, after the bootstrap, rather than inside the store's
   * `applyBootstrap`, because that also runs after every agent is created --
   * and "has this workspace ever had an agent" must be asked once, at the
   * door, not again the moment the answer becomes yes.
   */
  #applyUiMode(previousWorkspaceId: string | null): void {
    const s = this.store.getSnapshot();
    const id = s.activeWorkspaceId;
    if (!id) return;
    const isNew = s.bots.length === 0;
    /*
     * The fixtures are a demo and a review surface: they start the way a new
     * person's workspace does, with Show advanced off, so a screenshot shows
     * what customers see (2026-12 sweep). Turning it on is remembered as usual.
     */
    const r = resolveUiMode(id, isNew, previousWorkspaceId, this.transport instanceof FixtureTransport);
    this.store.set({ simple: r.mode === 'simple', welcomeDue: r.welcome === 'due' && isNew });
  }

  /** Settings → General → Show advanced, and the quiet links to it. */
  setSimple(simple: boolean): void {
    const id = this.store.getSnapshot().activeWorkspaceId;
    if (id) setUiMode(id, simple ? 'simple' : 'advanced');
    this.store.set({ simple });
  }

  /** The welcome was finished or skipped. It does not come back. */
  finishWelcome(): void {
    const id = this.store.getSnapshot().activeWorkspaceId;
    if (id) markWelcomed(id);
    this.store.set({ welcomeDue: false });
  }

  async refreshWorkspaces(): Promise<void> {
    try {
      const { workspaces, activeId } = await this.transport.request('workspace.list', {});
      this.store.set({ workspaces, activeWorkspaceId: activeId });
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * Open another workspace.
   *
   * Nothing is stopped. The daemon runs every workspace at once -- that is why
   * a routine in one still fires while you are looking at another -- so this
   * changes what this window is subscribed to and leaves the work where it is.
   */
  async switchWorkspace(workspaceId: string): Promise<boolean> {
    if (workspaceId === this.store.getSnapshot().activeWorkspaceId) return true;
    try {
      await this.#adopt(await this.transport.request('workspace.switch', { workspaceId }));
      return true;
    } catch (err) {
      this.#fail(err);
      return false;
    }
  }

  /** Make a workspace and open it. It arrives seeded, like a first run. */
  async createWorkspace(
    name: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      await this.#adopt(await this.transport.request('workspace.create', { name }));
      this.store.toast('info', `“${name}” is ready. It starts with its own agents.`);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async renameWorkspace(
    workspaceId: string,
    name: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      await this.transport.request('workspace.rename', { workspaceId, name });
      await this.refreshWorkspaces();
      if (workspaceId === this.store.getSnapshot().activeWorkspaceId) {
        const workspace = this.store.getSnapshot().workspace;
        if (workspace) this.store.set({ workspace: { ...workspace, name } });
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Delete a workspace and everything in it.
   *
   * `confirmName` is the name the user typed. It goes to the daemon rather
   * than being checked here and discarded: the daemon refuses a mismatch, so
   * the guard survives a second window, a script, and a bug in this file.
   */
  async removeWorkspace(
    workspaceId: string,
    confirmName: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      const result = await this.transport.request('workspace.remove', {
        workspaceId,
        confirmName,
      });
      this.store.setDrawer(null);
      await this.#adopt(result);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

export interface AppRuntime {
  store: Store;
  actions: Actions;
  transport: Transport;
}

export interface CreateRuntimeOptions {
  /**
   * Override the daemon address. The desktop shell supplies this so a packaged
   * app does not have to assume localhost; a browser leaves it unset and the
   * connection resolves the URL itself.
   */
  url?: string;
  /** The socket's token, when the shell supplied the URL. See `Connection`. */
  token?: string | null;
  /**
   * A transport made by the caller. The phone entry (phone/runtime.ts) brings
   * its own; the desktop leaves it unset and gets the fixtures or the socket.
   */
  transport?: Transport;
}

export function createRuntime(opts: CreateRuntimeOptions = {}): AppRuntime {
  const store = new Store();
  const transport: Transport = withEar(opts.transport ?? (fixturesRequested()
    ? new FixtureTransport()
    : new Connection(opts.url ? { url: opts.url, token: opts.token ?? null } : {})));
  const actions = new Actions(store, transport);

  transport.onStatus((status) => store.setStatus(status));
  store.setStatus(transport.status());

  for (const event of EVENTS) {
    transport.on(event, (data) => store.handle(event, data as EventPayloads[EventName]));
  }

  /*
   * Unread (UX 18): a reply that finished while its agent was not on screen
   * makes the agent's name bold in the rail; opening the agent clears it. On
   * the opening only -- a "Mark unread" chosen while looking at it stays.
   */
  transport.on('run.updated', ({ run }) => {
    const s = store.getSnapshot();
    if (finishedUnseen(run, activeBotId(s))) unread.mark(s.activeWorkspaceId, run.botId);
  });
  let onScreen: string | null = null;
  store.subscribe(() => {
    const s = store.getSnapshot();
    const now = activeBotId(s);
    if (now !== onScreen && now) unread.clear(s.activeWorkspaceId, now);
    onScreen = now;
  });

  /*
   * OS notifications and the app icon's count (UX 19, lib/notify.ts): an
   * agent that needs you or has finished while you are elsewhere. A no-op in
   * a browser and in the fixtures. Clicking one opens its conversation.
   */
  const notifier = new Notifier(shellPlatform(), (threadId) => void actions.openThread(threadId));
  setAppNotifier(notifier);
  const nameOf = (botId: string): string => store.getSnapshot().bots.find((b) => b.id === botId)?.name ?? 'An agent';
  transport.on('approval.requested', ({ approval }) => {
    if (approval.state !== 'pending') return;
    void notifier.consider(needsYouEvent(approval, nameOf(approval.botId)), activeBotId(store.getSnapshot()));
  });
  transport.on('run.updated', ({ run }) => {
    // A run stopped on an approval is told once, as that approval (lib/notify.ts runEvent).
    const s = store.getSnapshot();
    const e = runEvent(run, nameOf(run.botId), [...s.pendingApprovals, ...s.threadApprovals]);
    if (e) void notifier.consider(e, activeBotId(store.getSnapshot()));
  });
  const badge = (): void => void notifier.badge(store.getSnapshot().pendingApprovals.length);
  store.subscribe(badge);
  subscribePrefs(badge);

  /* A finished run may be the first answer: the question under it reads the moment again. */
  transport.on('run.updated', ({ run }) => {
    if (run.status === 'done' && actions.firstAnswerOpen()) void actions.refreshFirstAnswer();
  });

  // The event says which engine won and what it thinks of its credential; it
  // does not carry the stored view, so the window that did not make the change
  // re-reads it. Otherwise its picker keeps offering the old choice as current.
  transport.on('provider.changed', () => {
    void actions.refreshProvider();
  });

  /*
   * A finished "Log In with Lobstack", announced here rather than by the
   * button that started it -- because success takes that button away. The
   * daemon switches engines before it reports, so the sign-in gate has usually
   * gone by the time this arrives, and the only place left to say "Connected
   * to Northwind" is a toast. Re-reading the provider also brings the new
   * engine's models, which `provider.changed` does not carry.
   */
  transport.on('provider.signInResult', (r) => {
    if (r.status !== 'ready') return;
    // The person is in their browser; bring them back to see it connected.
    void focusMainWindow();
    // "Connected, $5 added" is news for a minute, then the card just says
    // who is signed in -- a credit line days later would read as a new grant.
    setTimeout(() => {
      if (store.getSnapshot().engineSignIn.kind === 'connected') store.setEngineSignIn(IDLE);
    }, 60_000);
    store.toast('info', connectedLine(r.orgName ?? '', r.credit ?? null));
    if (r.switched === false && r.message) store.toast('warn', r.message);
    void actions.testProvider();
  });

  // One path fills the app with data, and it runs again on every reconnect.
  transport.onOpen(() => {
    void actions.boot().then(() => {
      /* The demo shows what unread looks like on a first visit. */
      if (transport instanceof FixtureTransport) unread.seedIfUnknown(store.getSnapshot().activeWorkspaceId, FIXTURE_UNREAD);
    });
  });

  return { store, actions, transport };
}

const RuntimeContext = createContext<AppRuntime | null>(null);

export function RuntimeProvider({
  runtime,
  children,
}: {
  runtime: AppRuntime;
  children: ReactNode;
}): JSX.Element {
  return <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>;
}

function useRuntime(): AppRuntime {
  const rt = useContext(RuntimeContext);
  if (!rt) throw new Error('RuntimeProvider is missing.');
  return rt;
}

/**
 * The app state where there is one, and null where there is not.
 *
 * For leaf components that render inside and outside the app -- a bot's mark
 * is drawn in tests, in the fixture gallery and on the first-run screen before
 * any bot exists -- and only want to enrich themselves from state when it is
 * there. Everything else should use `useAppState`, which fails loudly.
 */
const NO_STORE = {
  subscribe: () => () => undefined,
  getSnapshot: () => null,
};
export function useOptionalAppState(): AppState | null {
  const rt = useContext(RuntimeContext);
  const store = rt?.store;
  return useSyncExternalStore<AppState | null>(
    store ? store.subscribe : NO_STORE.subscribe,
    store ? store.getSnapshot : NO_STORE.getSnapshot,
    store ? store.getSnapshot : NO_STORE.getSnapshot,
  );
}

/**
 * Plain words for everything inside, whatever the mode. A channel's "Waiting
 * on you" (its home and the tray) is a list of things to say yes or no to,
 * not a debugger: an approval there reads as Simple mode says it ("Use
 * GitHub: rerun workflow", the arguments behind "Show details") in Advanced
 * too. Nothing is hidden, only folded.
 */
export const PlainScope = createContext(false);

/** Simple mode is on for this workspace (lib/uiMode.ts), or this part of the screen is plain (PlainScope). */
export function useSimple(): boolean {
  const plain = useContext(PlainScope);
  return useOptionalAppState()?.simple === true || plain;
}

/**
 * Where this window is. LobstackOS has several windows open at once, and each
 * is somewhere of its own, while the store keeps one `view`: the window in
 * front's. Inside a window, `useAppState()` answers with that window's place.
 */
export type Place = Pick<AppState, 'view'> & Partial<Pick<AppState, 'apps' | 'settings'>>;
export const PlaceScope = createContext<Place | null>(null);

export function useAppState(): AppState {
  const { store } = useRuntime();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const place = useContext(PlaceScope);
  return useMemo(() => (place ? { ...state, ...place } : state), [state, place]);
}

export function useActions(): Actions {
  return useRuntime().actions;
}

/** What a run did that worked. A step that failed or was refused isn't one to repeat, even when the run went on. */
export function worked(detail: Pick<RunDetail, 'steps' | 'toolCalls'> | undefined): string[] {
  const failed = new Set((detail?.toolCalls ?? []).filter((c) => c.ok !== true).map((c) => c.stepId));
  return (detail?.steps ?? []).filter((s) => s.kind === 'tool' && s.summary.trim() && !failed.has(s.id)).map((s) => s.summary);
}

/**
 * Whether to offer to save the open thread as a skill.
 *
 * The rule itself is `shouldSuggestSkill` in core; this is only the wiring
 * that counts what the rule asks about. It lives here rather than in the card
 * because gathering the counts needs the store, and a component that reaches
 * for the store to decide whether to render itself is one nobody can test.
 *
 * Everything it reads is already in the thread view — the steps arrive with
 * `thread.get` and stay current through `step.created` — so no request is
 * made and the card appears the moment the last run settles.
 */
export function useSkillHint(): boolean {
  const { store } = useRuntime();
  const state = useAppState();
  const thread = state.thread;
  if (!thread) return false;

  let doneRuns = 0;
  let activeRuns = 0;
  const toolSummaries = new Set<string>();
  for (const run of state.runs) {
    if (run.status === 'done') {
      doneRuns += 1;
      // Matching `distilSkill`: unique summaries, and only from the runs that
      // actually worked. A failed run's steps are not a lesson worth keeping.
      for (const summary of worked(store.getSnapshot().runDetails[run.id])) toolSummaries.add(summary);
    } else if (run.status !== 'failed' && run.status !== 'cancelled') {
      activeRuns += 1;
    }
  }

  let humanTurns = 0;
  for (const id of state.messageIds) {
    if (store.getMessage(id)?.authorKind === 'human') humanTurns += 1;
  }

  return shouldSuggestSkill({
    doneRuns,
    activeRuns,
    uniqueToolSteps: toolSummaries.size,
    humanTurns,
    alreadySaved: state.skills.some((s) => s.sourceThreadId === thread.id),
    dismissed: Boolean(thread.skillHintDismissedAt),
  });
}

/**
 * Subscribe to one message.
 *
 * This is what keeps streaming cheap: a `message.delta` notifies only the
 * subscribers for that id, so a thread of forty messages re-renders one row.
 */
/**
 * The attachments on one message.
 *
 * Reads the store without subscribing separately, because attachments arrive
 * with the message and never change afterwards: `#onMessageCreated` sets them
 * before it emits, so the re-render `useMessage` already causes is the one that
 * picks them up. A second subscription here would fire at the same moment and
 * render the row twice.
 */
export function useAttachments(messageId: Id): Attachment[] {
  const { store } = useRuntime();
  return store.getAttachments(messageId);
}

/**
 * The files a bot put into the thread under one message.
 *
 * Same shape as `useAttachments` and for a slightly different reason.
 * Attachments never change after the message arrives; artifacts DO -- a bot
 * posts one part-way through a run. But `artifact.created` notifies through
 * `#emitMessage`, which is the channel `useMessage` is already subscribed to,
 * so the re-render that hook causes is the one that picks this up. A second
 * subscription would fire at the same instant and render the row twice.
 */
export function useArtifacts(messageId: Id): Artifact[] {
  const { store } = useRuntime();
  return store.getArtifacts(messageId);
}

/** Resolve a picture a reply refers to by name to a file in the open thread. */
export function useFileResolver(): (ref: string) => { sha256: string; mediaType: string } | null {
  const { store } = useRuntime();
  return store.findThreadFile;
}

export function useMessage(id: Id): Message | undefined {
  const { store } = useRuntime();
  const { subscribe, snapshot } = useMemo(
    () => ({
      subscribe: (listener: () => void) => store.subscribeMessage(id, listener),
      snapshot: () => store.getMessage(id),
    }),
    [store, id],
  );
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
