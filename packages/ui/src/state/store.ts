import type {
  AccessView,
  AccountView,
  Artifact,
  Attachment,
  Approval,
  Bootstrap,
  ConnectorCatalogEntry,
  Bot,
  BotPresence,
  Channel,
  Connector,
  EventName,
  EventPayloads,
  Id,
  Message,
  ProviderView,
  ReportContext,
  Routine,
  Trigger,
  TriggerCatalogInfo,
  RoutineMiss,
  Run,
  RunDetail,
  Repo,
  Skill,
  SpendSummary,
  Step,
  Thread,
  ThreadView,
  ToolCall,
  Workspace,
  WorkspaceSummary,
  PhoneRelayView,
  SharingView,
  FirstAnswerView,
} from '@harness/core';
import { EMPTY_SHARING } from '@harness/core';
import type { ConnectionStatus } from '../client/transport.js';
import { IDLE, afterResult, afterStarted, type SignInPhase } from '../lib/lobstackSignIn.js';
import { sourceUrlOf } from '../lib/links.js';
import { withRuns } from '../lib/liveRuns.js';
import { settingsOpenFor, type SettingsOpen, type SettingsTab } from '../lib/settingsSections.js';
import { appsOpenFor, type AppsOpen, type AppsPage, type AppsSheet } from '../lib/appsCatalog.js';

/* ------------------------------------------------------------------ */
/* Shape                                                               */
/* ------------------------------------------------------------------ */

/** Settings' parts, and the older tab ids that still open them (lib/settingsSections.ts). */
export type { SettingsOpen, SettingsSection, SettingsTab } from '../lib/settingsSections.js';
export type { AppsFilter, AppsOpen, AppsPage, AppsSheet } from '../lib/appsCatalog.js';

/** The old Skills page's two tabs; both open the Store window on Skills now. */
export type SkillsTab = 'installed' | 'library';

/** A field of the bot profile a link can open straight to. */
export type BotFocus = 'budget' | 'repo' | 'model' | 'learning' | 'performance' | 'approvals';

export type View =
  /** Where the app opens: what is happening, what needs you, what was made. */
  | { kind: 'home' }
  /**
   * Every document, file and table agents have made. `tableId` opens one table
   * (Tables lives here now; the old `tables` view kind lands on it).
   */
  | { kind: 'library'; tableId?: Id }
  /** Every agent as a card: its face, its job, what it is doing now. The rail's Agents. */
  | { kind: 'agents' }
  /** One agent's own page: who it is, what it can do, what it knows. */
  | { kind: 'agent'; botId: Id; focus?: BotFocus }
  /** Every finished job, by day. */
  | { kind: 'receipts'; /** Only this agent's. */ botId?: Id }
  /** What every agent is doing now. */
  | { kind: 'work' }
  /** Every team as a crew: who is on it, who is working, who waits on you. The rail's Teams. */
  | { kind: 'teams' }
  | { kind: 'thread'; threadId: Id }
  /** A channel's own page: who is in it, and every thread in it. */
  | { kind: 'channel'; channelId: Id }
  | { kind: 'new_channel' }
  /** Make a workspace: a whole separate database with its own everything. */
  | { kind: 'new_workspace' }
  /** `focus`: the card to open with the keyboard on it (the palette's "Review next"). */
  | { kind: 'approvals'; focus?: Id }
  /** Automations: schedules and events in one list, with a When column. */
  | { kind: 'routines' }
  /** The old Events page: lands on Automations (setView). */
  | { kind: 'triggers' }
  /**
   * Store, a page of its own (UX 10): its own breadcrumb, its row in
   * the rail lit. What is open inside it (tab, page, sheet) is `apps`.
   */
  | { kind: 'apps' }
  /**
   * The old Connectors and Skills pages: both become `apps` (setView), so
   * every link to them still lands -- `skills` on the Skills chip.
   */
  | { kind: 'connectors' }
  | { kind: 'skills'; tab?: SkillsTab }
  /**
   * Spend: the month's total, each agent against its budget, every run with
   * its cost (filterable, with the invoice CSV), and the detail tables folded.
   * Runs, Performance and Background tasks were pages of their own; their
   * view kinds land here (setView). `client` and `botId` filter the run list
   * (an agent's "this month" line links here with its `botId`).
   */
  | { kind: 'spend'; client?: string | null; botId?: Id }
  /** The old Performance page: lands on Spend. */
  | { kind: 'performance' }
  /** The old Background tasks page: lands on Spend (the tasks themselves wait in Approvals). */
  | { kind: 'jobs' }
  /** The old Runs page: lands on Spend, keeping its client filter. */
  | { kind: 'runs'; client?: string | null }
  /** One run as a timeline. Opened from a reply's step trace or from Runs. */
  | { kind: 'run'; runId: Id }
  /** The old Tables page: lands on Library › Tables, keeping `tableId`. */
  | { kind: 'tables'; tableId?: Id }
  /**
   * Opens the Settings dialog over whatever is on screen, at one part -- a
   * readiness fix, say. Never the view itself: `setView` turns it into
   * `settings` below and leaves the view where it was.
   */
  | { kind: 'settings'; tab?: SettingsTab }
  /**
   * `job` opens straight on one starter job's ready agent (lib/starterJobs.ts);
   * `browse` on every written-up job (the welcome's "See all").
   */
  | { kind: 'first_bot'; job?: string; browse?: boolean; /** Where a start with no agents lands, rather than something asked for. */ landing?: boolean };

export type Drawer =
  /** `focus` scrolls the editor to one field and selects it -- the spend view
      opens a bot here pointing at its budget. */
  | { kind: 'bot'; botId: Id; focus?: BotFocus }
  /** Who is in a channel -- which is who can be @mentioned in it. */
  | { kind: 'channel'; channelId: Id }
  | { kind: 'connector'; connectorId: Id }
  /** Opens the Store window with that app's add sheet: never a drawer now. */
  | { kind: 'connector_add'; connectorKind: string }
  | { kind: 'routine'; routineId: Id }
  | { kind: 'routine_new' }
  /** Rename a workspace, or delete it. The only place delete is reachable. */
  | { kind: 'workspace'; workspaceId: string }
  | null;

/**
 * A button on a toast.
 *
 * Only for a step that can really be taken back from here -- re-binding a
 * connector somebody just unticked, say. Never an "Undo" for something the
 * daemon has already destroyed: a button that cannot do what it says is worse
 * than no button.
 */
export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: string;
  level: 'info' | 'warn' | 'error';
  message: string;
  action?: ToastAction;
  /**
   * A happy Lob (avatars.tsx) beside the words: this toast says a person just
   * said yes.
   */
  mark?: 'approved' | /** An agent's question, which the desktop shows in its own place. */ 'asks';
}

export interface AppState {
  /**
   * A message to bring into view once its thread is open: a search result or
   * a link to an earlier conversation. Cleared by the thread once it has
   * scrolled there.
   */
  focusMessageId: Id | null;
  status: ConnectionStatus;
  ready: boolean;
  /**
   * Why there is still nothing on screen, when the socket itself is fine.
   *
   * A daemon that is up and cannot open a workspace answers `system.bootstrap`
   * with an error. The connection is open, so the boot screen has nothing to
   * complain about and used to sit on "Connecting…" indefinitely with the real
   * message spending six seconds in a toast. This is that message, kept.
   */
  bootError: string | null;
  /** The lock screen is up: the service answers this window only what is on it. */
  locked: boolean;
  /** Every agent on this computer is paused: none begins a step until it is off. */
  agentsPaused: boolean;

  product: Bootstrap['product'] | null;
  workspace: Workspace | null;
  /**
   * Every workspace on this install, and which one everything else here
   * belongs to.
   *
   * `bots`, `channels`, `connectors`, `skills`, `routines` and the open thread
   * are all `activeWorkspaceId`'s. Switching replaces every one of them in a
   * single `applyBootstrap`, which is why a switch returns a whole bootstrap
   * rather than a diff.
   */
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  bots: Bot[];
  channels: Channel[];
  presence: Record<Id, BotPresence>;
  connectors: Connector[];
  /** The connector registry. Fetched once, when the connectors view opens. */
  catalog: ConnectorCatalogEntry[];
  repos: Repo[];
  /**
   * Whether `repos` is the daemon's list or only the empty one the store
   * starts with. The two look identical, and a bound bot checked against the
   * starting one reads as "repository removed". Read through `knownRepos`.
   */
  reposLoaded: boolean;
  skills: Skill[];
  routines: Routine[];
  /**
   * Triggers, and the catalogue of kinds a trigger can be.
   *
   * The catalogue is fetched rather than imported from `@harness/core` for the
   * same reason the connector catalogue is: what the DAEMON will accept is the
   * only answer that matters, and a client that read its own copy would offer a
   * kind an older daemon has never heard of.
   */
  triggers: Trigger[];
  triggerCatalog: TriggerCatalogInfo[];
  /**
   * Webhook addresses for triggers a bot set up, shown once. In memory only,
   * like every other secret-bearing value: a reload loses it, and the Triggers
   * page offers a new address instead.
   */
  issuedUrls: Array<{ triggerId: Id; name: string; url: string }>;
  /** Scheduled times missed while the app was closed. See MissedRoutines. */
  missedRoutines: RoutineMiss[];
  auth: Bootstrap['auth'] | null;
  models: Bootstrap['models'];
  engine: string;
  /*
   * What version the daemon is. It has always arrived in the bootstrap and was
   * read for exactly one thing -- the protocol-mismatch sentence -- so the app
   * knew its own version and never said it anywhere. Settings says it now,
   * which is the first question anybody answering "which build are you on?"
   * has to be able to answer.
   */
  daemonVersion: string | null;
  /** This LobstackOS runs on a computer in Lobstack Cloud. */
  inCloud: boolean;
  /**
   * The engine choice, as the daemon has it stored.
   *
   * Separate from `engine` because the two disagree, and the disagreement is
   * the interesting case: a launch flag pins the running engine while the
   * stored choice says something else, and a picker that showed only one of
   * them would either lie about what is running or lie about what was chosen.
   * Null until `provider.get` answers.
   */
  provider: ProviderView | null;
  /**
   * "Log In with Lobstack", once for the whole window.
   *
   * It used to be each button's own state, so the Home card, Settings and the
   * gate could each show a fresh button while another was waiting on the
   * browser -- and every press minted another key. Here, every place that
   * offers the sign-in shows the same pending code, and a second press
   * cannot start a second one.
   */
  engineSignIn: SignInPhase;
  /** Where the daemon keeps the workspace, and whether it is on a network. */
  storage: Bootstrap['storage'] | null;
  /**
   * Who this window is, and whether other people use this daemon. Null for an
   * older daemon, which has one user. Attribution ("Started by Maaz") and the
   * "only Maaz can approve this" rule show only while `shared` is true, so a
   * single-user install looks exactly as it always has.
   */
  access: AccessView | null;
  /**
   * Approve from your phone: the paired phones, a pairing in progress, and
   * which cards are also on a phone. Null until Settings asks or a card goes
   * out; the daemon keeps it and says when it changes.
   */
  phone: PhoneRelayView | null;
  /**
   * Who this computer is logged in to Lobstack as (`account.get`, and the
   * `account.changed` event). Null until the daemon has said, and for a
   * daemon from before accounts.
   */
  account: AccountView | null;
  /**
   * Whether the workspace on screen is shared with a Lobstack team, and what
   * is waiting on the person: suggestions, conflicts, edits not yet sent.
   * From `share.status` and the `share.updated` event; never fetched from the
   * network by the window itself.
   */
  sharing: SharingView;
  /** "Share this workspace…" is open. */
  shareDialog: boolean;
  /** The history of one shared item is open. */
  sharedHistory: { itemId: string; name: string } | null;

  view: View;
  drawer: Drawer;
  paletteOpen: boolean;
  /**
   * The Settings dialog, when it is open: which part, and a group in it to
   * bring into view. It sits over the view rather than replacing it, so
   * closing it puts you back exactly where you were.
   */
  settings: SettingsOpen | null;
  /**
   * The Store window, when it is open: which chip, what page or sheet
   * inside it. Over the view, like Settings; the two never show together.
   */
  apps: AppsOpen | null;

  /** The open thread. Message bodies live outside the snapshot; see below. */
  thread: Thread | null;
  threadLoading: boolean;
  messageIds: Id[];
  /** How many messages of the open thread come before `messageIds`, and aren't read yet. */
  earlier: number;
  runs: Run[];
  threadApprovals: Approval[];
  /**
   * Every run still going, in any thread, by id: queued, running, or stopped
   * on a person's yes. `runs` above is the open thread only; this is what the
   * live marks read to show work happening somewhere else -- the channel header's
   * "2 agents working" and a reply still being written. Seeded from
   * `home.overview` at boot and kept by `run.updated`, which the daemon sends
   * for every run whichever thread is open. See `liveRuns.ts`.
   */
  liveRuns: Record<Id, Run>;

  /** Expanded run traces, fetched lazily when a run card is opened. */
  runDetails: Record<Id, RunDetail>;
  expandedRuns: Record<Id, boolean>;

  pendingApprovals: Approval[];
  /**
   * Whether `pendingApprovals` has been read from the daemon in this
   * workspace yet. Until it has, an empty list means "not known", not
   * "nothing waiting": Home draws its loading shape instead of the
   * all-clear and then a list that pushes the page down (UX 1).
   */
  approvalsLoaded: boolean;
  /**
   * Suggestions waiting on a Keep, per agent (bots that learn, step 2).
   * Null until read: Home waits for it with the rest, so "When you have a
   * minute" does not arrive a beat later and push the page down.
   */
  improvementCounts: Record<Id, number> | null;
  /**
   * The audit trail: decided approvals, newest first, read from the daemon.
   *
   * `approval.resolved` merges into the head of it so a decision made here
   * appears without a refetch, but the list itself comes from the database and
   * is therefore the real record rather than what one client happened to see.
   */
  recentDecisions: Approval[];
  spend: SpendSummary | null;
  toasts: Toast[];
  /**
   * The "Send report" dialog, when it is open, and what it is about. Opening it
   * sends nothing; only its Send button does. See ReportDialog.
   */
  report: ReportContext | null;
  /** The daemon's last run crashed, and has not been reported or dismissed. */
  previousCrash: NonNullable<Bootstrap['previousCrash']> | null;
  /**
   * Simple mode (lib/uiMode.ts): fewer controls, plain words for tool calls.
   * New workspaces start simple; existing ones advanced. False until the
   * window has decided, so nothing a person relies on hides during boot.
   */
  simple: boolean;
  /** The full-screen welcome is still owed to this workspace (new ones only, once). */
  welcomeDue: boolean;
  /**
   * A team just made from a template: its home opens with "Ask your team
   * anything" focused, once (ChannelPage's AskTeam clears it).
   */
  askFocus: Id | null;
  /**
   * What that box starts with: the team template's first question
   * (core teams.ts `starter`), typed in and one Enter away. Cleared with
   * `askFocus`. Null: the box starts empty.
   */
  askDraft: string | null;
  /**
   * Install-to-first-answer (core firstAnswer.ts): the two moments and the
   * person's answer about sharing it. Null until read, and on a daemon from
   * before it. Drives the one question under the first answer.
   */
  firstAnswer: FirstAnswerView | null;
}

/**
 * One shared empty array, so a message with no attachments returns the SAME
 * reference every time. A fresh `[]` per call would make every
 * `useSyncExternalStore` snapshot compare unequal and re-render the thread on
 * every event.
 */
const NO_ATTACHMENTS: Attachment[] = [];

/** The same, for artifacts, and for the same re-render reason. */
const NO_ARTIFACTS: Artifact[] = [];

const EMPTY: AppState = {
  status: 'connecting',
  ready: false,
  bootError: null,
  locked: false,
  agentsPaused: false,
  product: null,
  workspace: null,
  workspaces: [],
  activeWorkspaceId: '',
  bots: [],
  channels: [],
  presence: {},
  connectors: [],
  catalog: [],
  repos: [],
  reposLoaded: false,
  skills: [],
  routines: [],
  triggers: [],
  triggerCatalog: [],
  issuedUrls: [],
  missedRoutines: [],
  auth: null,
  models: [],
  engine: '',
  daemonVersion: null,
  inCloud: false,
  provider: null,
  engineSignIn: IDLE,
  storage: null,
  access: null,
  phone: null,
  account: null,
  sharing: EMPTY_SHARING,
  shareDialog: false,
  sharedHistory: null,
  view: { kind: 'home' },
  drawer: null,
  paletteOpen: false,
  settings: null,
  apps: null,
  thread: null,
  threadLoading: false,
  focusMessageId: null,
  messageIds: [],
  earlier: 0,
  runs: [],
  threadApprovals: [],
  liveRuns: {},
  runDetails: {},
  expandedRuns: {},
  pendingApprovals: [],
  approvalsLoaded: false,
  improvementCounts: null,
  recentDecisions: [],
  spend: null,
  toasts: [],
  report: null,
  previousCrash: null,
  simple: false,
  welcomeDue: false,
  askFocus: null,
  askDraft: null,
  firstAnswer: null,
};

const TOAST_MS = 6000;

/** How many decided approvals the inbox shows. One screenful, not a log. */
const DECISION_MEMORY = 20;

function upsert<T extends { id: Id }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const copy = list.slice();
  copy[i] = item;
  return copy;
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

/**
 * A hand-rolled store, about 250 lines, because the alternative is a
 * dependency that would still need every one of the reducers below.
 *
 * The one non-obvious decision is that message bodies do not live in the
 * snapshot. `message.delta` arrives many times a second during a run; if the
 * body were a field on a state object, every keystroke of model output would
 * produce a new state, a new message array, and a re-render of every row in the
 * thread. Instead messages sit in a Map with their own per-id subscriber sets,
 * so a delta wakes exactly one component and the rest of the thread does not
 * even know it happened.
 */
/**
 * Where an old page's link lands now. The rooms were merged (2026-12 sweep):
 * Runs, Performance and Background tasks are one Spend page; Events is part
 * of Automations; Tables is a collection in Library. Their view kinds stay in
 * `View` so every link, palette entry, menu item and agent-opened page that
 * still names them arrives somewhere sensible rather than nowhere.
 */
export function landingFor(view: View): View {
  switch (view.kind) {
    case 'runs':
      return view.client ? { kind: 'spend', client: view.client } : { kind: 'spend' };
    case 'performance':
    case 'jobs':
      return { kind: 'spend' };
    case 'triggers':
      return { kind: 'routines' };
    case 'tables':
      return view.tableId ? { kind: 'library', tableId: view.tableId } : { kind: 'library', tableId: '' };
    default:
      return view;
  }
}

export class Store {
  #state: AppState = EMPTY;
  readonly #listeners = new Set<() => void>();

  readonly #messages = new Map<Id, Message>();
  /**
   * Attachments by the message they belong to.
   *
   * Keyed by message rather than held on the message, because `Message` is what
   * the daemon sends and a client-side field on it would be a second source of
   * truth that `#onMessageCreated` would have to merge. A map keeps the two
   * apart: the message is replaced wholesale on every event, the attachments
   * are not.
   */
  readonly #attachments = new Map<Id, Attachment[]>();
  /*
   * Files a bot put INTO the thread, keyed by the message they hang under.
   *
   * The mirror of #attachments, and deliberately a separate map rather than a
   * widened one: an attachment is context FOR a message and an artifact is
   * its output, they render in different places, and the two tables they come
   * from are separate precisely so binary can never be mistaken for model
   * input.
   */
  readonly #artifacts = new Map<Id, Artifact[]>();
  readonly #messageListeners = new Map<Id, Set<() => void>>();

  #toastSeq = 0;
  readonly #toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /* ------------------------------ reads ------------------------------ */

  getSnapshot = (): AppState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getMessage = (id: Id): Message | undefined => this.#messages.get(id);
  getAttachments = (messageId: Id): Attachment[] =>
    this.#attachments.get(messageId) ?? NO_ATTACHMENTS;

  getArtifacts = (messageId: Id): Artifact[] => this.#artifacts.get(messageId) ?? NO_ARTIFACTS;

  /**
   * A file in the open thread, by the name a reply calls it (`chart.png`,
   * `./out/chart.png`) or by hash. What lets `![Revenue](chart.png)` in a
   * bot's answer draw the chart it just made instead of a dead link. Newest
   * wins when two files share a name.
   */
  findThreadFile = (ref: string): { sha256: string; mediaType: string } | null => {
    const clean = ref.trim().replace(/^attachment:/, '').replace(/^\.?\//, '');
    const base = (clean.split(/[\\/]/).pop() ?? '').toLowerCase();
    if (!base) return null;
    let hit: { sha256: string; mediaType: string; at: string } | null = null;
    const consider = (f: { sha256: string; name: string; mediaType: string; createdAt: string }): void => {
      if (f.sha256 !== clean && f.name.toLowerCase() !== base) return;
      if (!hit || f.createdAt > hit.at) hit = { sha256: f.sha256, mediaType: f.mediaType, at: f.createdAt };
    };
    for (const rows of this.#artifacts.values()) rows.forEach(consider);
    for (const rows of this.#attachments.values()) rows.forEach(consider);
    const found = hit as { sha256: string; mediaType: string; at: string } | null;
    return found ? { sha256: found.sha256, mediaType: found.mediaType } : null;
  };

  /**
   * The newest file in the open thread that was brought in from `url` (media
   * capture records the address), so a click on that link in a reply opens
   * the file rather than fetching it again.
   */
  findArtifactBySource = (url: string): Artifact | null => {
    let hit: Artifact | null = null;
    for (const rows of this.#artifacts.values()) {
      for (const a of rows) {
        if (sourceUrlOf(a) === url && (!hit || a.createdAt > hit.createdAt)) hit = a;
      }
    }
    return hit;
  };

  subscribeMessage = (id: Id, listener: () => void): (() => void) => {
    let set = this.#messageListeners.get(id);
    if (!set) {
      set = new Set();
      this.#messageListeners.set(id, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.#messageListeners.delete(id);
    };
  };

  /* ------------------------------ writes ----------------------------- */

  #emit(): void {
    for (const l of [...this.#listeners]) l();
  }

  #emitMessage(id: Id): void {
    const set = this.#messageListeners.get(id);
    if (!set) return;
    for (const l of [...set]) l();
  }

  set(patch: Partial<AppState>): void {
    /*
     * Leaving the Apps page by any route -- a thread opened, setView, a caller
     * patching `view` itself -- takes its open state with it. Left behind,
     * `apps` reads as the window opened over the new view (AppsHost) and as an
     * overlay that blocks Esc-to-stop. A window opened over a view with
     * openAppsOver is not touched: there the view was never `apps`.
     */
    if (
      patch.view &&
      patch.view.kind !== 'apps' &&
      this.#state.view.kind === 'apps' &&
      !('apps' in patch)
    ) {
      patch = { ...patch, apps: null };
    }
    this.#state = { ...this.#state, ...patch };
    this.#emit();
  }

  setStatus(status: ConnectionStatus): void {
    this.set({ status });
  }

  /**
   * Forget everything that belonged to the workspace we are leaving.
   *
   * Called before the new workspace's bootstrap is applied. Ids are random, so
   * nothing would collide -- but a thread, a run trace, an approval or a cached
   * message body left over from Engineering has no business being reachable
   * while the window says Marketing, and "it can never be rendered" is a much
   * weaker guarantee than "it is not there".
   */
  forgetWorkspaceContents(): void {
    this.#messages.clear();
    this.#attachments.clear();
    this.set({
      thread: null,
      threadLoading: false,
      messageIds: [],
      earlier: 0,
      runs: [],
      threadApprovals: [],
      liveRuns: {},
      runDetails: {},
      expandedRuns: {},
      pendingApprovals: [],
      approvalsLoaded: false,
      improvementCounts: null,
      recentDecisions: [],
      spend: null,
      drawer: null,
      sharing: EMPTY_SHARING,
      sharedHistory: null,
    });
  }

  applyBootstrap(b: Bootstrap): void {
    const presence: Record<Id, BotPresence> = {};
    for (const p of b.presence) presence[p.botId] = p;
    this.set({
      ready: true,
      bootError: null,
      product: b.product,
      workspace: b.workspace,
      workspaces: b.workspaces,
      activeWorkspaceId: b.activeWorkspaceId,
      bots: b.bots,
      channels: b.channels,
      presence,
      connectors: b.connectors,
      skills: b.skills,
      routines: b.routines,
      // An older daemon sends none: not loaded, and `boot` asks for them.
      repos: Array.isArray(b.repos) ? b.repos : [],
      reposLoaded: Array.isArray(b.repos),
      missedRoutines: b.missedRoutines ?? [],
      auth: b.auth,
      models: b.models,
      engine: b.engine,
      daemonVersion: b.daemonVersion ?? null,
      inCloud: b.inCloud === true,
      storage: b.storage,
      previousCrash: b.previousCrash ?? null,
      access: b.access ?? null,
    });
  }

  /** Somebody was added or removed here: whether the server is shared may have changed. */
  setShared(shared: boolean): void {
    const access = this.getSnapshot().access;
    if (access && access.shared !== shared) this.set({ access: { ...access, shared } });
  }

  openReport(context: ReportContext): void {
    this.set({ report: context });
  }

  closeReport(): void {
    this.set({ report: null });
  }

  clearPreviousCrash(): void {
    this.set({ previousCrash: null });
  }

  /**
   * Replace the open thread wholesale. The only place that rebuilds a thread.
   *
   * The view carries the steps and tool calls for every run in the thread, so
   * the traces are seeded here rather than fetched one `run.get` per run. That
   * also means a `step.created` for any run in this thread always has a detail
   * to land in -- no race between the thread load and the first event.
   */
  openThreadView(view: ThreadView): void {
    /*
     * Every list is read through `list()`, and that is not defensive
     * programming for its own sake.
     *
     * `for (const a of view.attachments)` threw `attachments is not iterable`
     * on a real machine. The cause was a 0.4.x window talking to a daemon from
     * 0.3.1, whose `threadView` predates attachments and returns six lists
     * where this expects seven. The type says the field is there; the process
     * on the other end of the socket had never heard of it.
     *
     * Two things made that much worse than a missing image strip. The throw
     * happened after `#attachments.clear()` and before the `set()` below, so
     * the store was left holding the PREVIOUS thread's messages with
     * `threadLoading` false -- a window showing the wrong conversation and no
     * sign anything had failed. And the only thing the person saw was a toast
     * reading "r.attachments is not iterable", four times, which names a
     * minified variable and no cause at all.
     *
     * A thread with no attachment rows renders fine. A thread that does not
     * render is a broken app. Where those two are the options, take the first
     * and let `checkProtocol` be the thing that explains why.
     */
    const list = <T>(rows: readonly T[] | undefined | null): readonly T[] =>
      Array.isArray(rows) ? rows : [];

    const messages = list(view.messages);
    const runs = list(view.runs);
    const approvals = list(view.approvals);

    for (const m of messages) this.#messages.set(m.id, m);

    const byMessage = new Map<Id, Attachment[]>();
    for (const a of list(view.attachments)) {
      const held = byMessage.get(a.messageId);
      if (held) held.push(a);
      else byMessage.set(a.messageId, [a]);
    }

    /*
     * `list()` rather than a bare read: an older daemon does not send this
     * field at all, and the guard exists because a missing field once left
     * the store holding the PREVIOUS thread's rows.
     *
     * Rows with a null messageId are run-scoped -- every artifact written
     * before V14 is one -- and simply do not hang under a bubble. Skipped
     * rather than bucketed under a falsy key, which would put them all
     * together under one message that does not exist.
     */
    const artifactsByMessage = new Map<Id, Artifact[]>();
    for (const a of list(view.artifacts)) {
      if (!a.messageId) continue;
      const held = artifactsByMessage.get(a.messageId);
      if (held) held.push(a);
      else artifactsByMessage.set(a.messageId, [a]);
    }

    const runDetails: Record<Id, RunDetail> = {};
    for (const run of runs) runDetails[run.id] = { run, steps: [], toolCalls: [] };
    for (const step of list(view.steps)) runDetails[step.runId]?.steps.push(step);
    for (const call of list(view.toolCalls)) runDetails[call.runId]?.toolCalls.push(call);
    for (const detail of Object.values(runDetails)) {
      detail.steps.sort((a, b) => a.ordinal - b.ordinal);
    }

    // Built first, swapped last: nothing above this line touches the store, so
    // a throw anywhere in it leaves the open thread exactly as it was rather
    // than half-replaced.
    this.#attachments.clear();
    for (const [messageId, rows] of byMessage) this.#attachments.set(messageId, rows);
    this.#artifacts.clear();
    for (const [messageId, rows] of artifactsByMessage) this.#artifacts.set(messageId, rows);

    this.set({
      thread: view.thread,
      threadLoading: false,
      messageIds: messages.map((m) => m.id),
      earlier: view.earlier ?? 0,
      runs: [...runs],
      threadApprovals: [...approvals],
      liveRuns: withRuns(this.#state.liveRuns, runs),
      runDetails,
      view: { kind: 'thread', threadId: view.thread.id },
    });
  }

  /** The part of the open thread before what is here (`thread.earlier`). Nothing already here is replaced: it may have moved on since. */
  addEarlier(view: ThreadView): void {
    const was = this.#state;
    if (was.thread?.id !== view.thread.id) return;
    const here = new Set(was.messageIds);
    const messages = view.messages.filter((m) => !here.has(m.id));
    for (const m of messages) this.#messages.set(m.id, m);
    const under = <T extends { messageId: Id | null }>(held: Map<Id, T[]>, rows: readonly T[]): void => {
      for (const m of messages) {
        const its = rows.filter((r) => r.messageId === m.id);
        if (its.length > 0) held.set(m.id, its);
      }
    };
    under(this.#attachments, view.attachments);
    under(this.#artifacts, view.artifacts);
    const runs = view.runs.filter((r) => !was.runs.some((x) => x.id === r.id));
    const runDetails = { ...was.runDetails };
    for (const run of runs) {
      runDetails[run.id] = {
        run,
        steps: view.steps.filter((x) => x.runId === run.id).sort((a, b) => a.ordinal - b.ordinal),
        toolCalls: view.toolCalls.filter((x) => x.runId === run.id),
      };
    }
    this.set({
      messageIds: [...messages.map((m) => m.id), ...was.messageIds],
      earlier: view.earlier ?? 0,
      runs: [...runs, ...was.runs],
      runDetails,
      threadApprovals: [...view.approvals.filter((a) => !was.threadApprovals.some((x) => x.id === a.id)), ...was.threadApprovals],
    });
  }

  /**
   * A channel made or changed: from the reply to this client's own
   * `channel.create` / `channel.update`, or from `channel.updated`, which the
   * daemon sends every window for every write to a channel. Both can arrive
   * for one change; an upsert makes the second a no-op.
   */
  putChannel(channel: Channel): void {
    this.set({ channels: upsert(this.#state.channels, channel) });
  }

  setView(view: View): void {
    if (view.kind === 'settings') {
      this.openSettings(view.tab);
      return;
    }
    if (view.kind === 'connectors' || view.kind === 'skills') {
      this.openApps(appsOpenFor(view));
      return;
    }
    if (view.kind === 'apps') {
      this.openApps(this.#state.view.kind === 'apps' && this.#state.apps ? this.#state.apps : { filter: 'all' });
      return;
    }
    /* Going somewhere from inside Settings -- Open Spend, a memory's run --
       means leaving it: the place is under the dialog. */
    this.set({ view: landingFor(view), paletteOpen: false, settings: null, apps: null });
  }

  /** Open Settings at a part, by its id or an older tab id. */
  openSettings(tab?: SettingsTab | null): void {
    this.set({ settings: settingsOpenFor(tab), paletteOpen: false, ...(this.#state.view.kind === 'apps' ? {} : { apps: null }) });
  }

  /**
   * Open Settings › Runtime at one runtime's own setup: an agent program
   * chosen from the composer's "Who does the work" that is not installed or
   * signed in yet goes through the same setup as Settings (RuntimeList.tsx).
   * `agentId` is the catalogue's (`claude-code`), or an account (`copilot`).
   */
  openRuntimeSetup(agentId: string): void {
    this.set({ settings: { section: 'runtime', anchor: `runtime-${agentId}` }, paletteOpen: false, ...(this.#state.view.kind === 'apps' ? {} : { apps: null }) });
  }

  /** Go to the Store (UX 10), open at a tab, a page or a sheet. */
  openApps(open: AppsOpen = { filter: 'all' }): void {
    this.set({ view: { kind: 'apps' }, apps: { ...open }, paletteOpen: false, settings: null });
  }

  /**
   * Add one app without leaving where you are: the Store window over
   * the view, opened on its add sheet -- a connect asked for from a
   * conversation, a new agent or its intro. On the Apps page it is the page's
   * own sheet.
   */
  openAppsOver(open: AppsOpen): void {
    this.set({ apps: { ...open }, paletteOpen: false, settings: null });
  }

  /** Close the window over the view. The Apps page itself does not close; it is left. */
  closeApps(): void {
    if (this.#state.view.kind === 'apps') return;
    if (this.#state.apps) this.set({ apps: null });
  }

  /** A chip: back to the grid with it on. */
  setAppsFilter(filter: AppsOpen['filter']): void {
    const apps = this.#appsOpen();
    if (apps) this.set({ apps: { ...apps, filter, page: null, sheet: null } });
  }

  /** A page inside the window (null: back to the grid). Keeps the chip. */
  setAppsPage(page: AppsPage | null): void {
    const apps = this.#appsOpen();
    if (apps) this.set({ apps: { ...apps, page, sheet: null } });
  }

  /** The sheet over the grid (null: closed). */
  /** What is open in the Store: the window's, or the page's (which is never nothing). */
  #appsOpen(): AppsOpen | null {
    return this.#state.apps ?? (this.#state.view.kind === 'apps' ? { filter: 'all' } : null);
  }

  setAppsSheet(sheet: AppsSheet | null): void {
    const apps = this.#appsOpen();
    if (apps) this.set({ apps: { ...apps, sheet } });
  }

  closeSettings(): void {
    if (this.#state.settings) this.set({ settings: null });
  }

  setDrawer(drawer: Drawer): void {
    /* Adding an app is the Store window's sheet now, wherever it is asked from. */
    if (drawer?.kind === 'connector_add') {
      this.openAppsOver(appsOpenFor(drawer));
      return;
    }
    /* The drawer sits under the dialog: opening an agent from Settings
       (Permissions, a rule) closes Settings so the agent is in front. */
    this.set(drawer ? { drawer, settings: null, ...(this.#state.view.kind === 'apps' ? {} : { apps: null }) } : { drawer });
  }

  setPalette(open: boolean): void {
    /* The palette sits in the centre, under the dialog: opening it closes
       Settings, and its own Settings entries open the dialog again. */
    this.set(open ? { paletteOpen: true, settings: null, ...(this.#state.view.kind === 'apps' ? {} : { apps: null }) } : { paletteOpen: false });
  }

  toggleRun(runId: Id): void {
    const expanded = { ...this.#state.expandedRuns };
    expanded[runId] = !expanded[runId];
    this.set({ expandedRuns: expanded });
  }

  putRunDetail(detail: RunDetail): void {
    this.set({ runDetails: { ...this.#state.runDetails, [detail.run.id]: detail } });
  }

  setPendingApprovals(list: Approval[]): void {
    this.set({ pendingApprovals: list, approvalsLoaded: true });
  }

  /** The decided list, as the daemon has it. */
  setDecisions(list: Approval[]): void {
    this.set({ recentDecisions: list.slice(0, DECISION_MEMORY) });
  }

  setSpend(spend: SpendSummary): void {
    this.set({ spend });
  }

  /**
   * Re-read the credential without re-reading the whole workspace.
   *
   * The sign-in gate needs to be able to answer "have you signed in yet" on a
   * button press, and a full bootstrap to answer that would throw away every
   * open thread and scroll position on a screen the user has not left.
   */
  setAuth(auth: AppState['auth']): void {
    this.set({ auth });
  }

  /**
   * The stored view also says whether a sign-in is waiting in the browser --
   * which is how a window opened mid-sign-in, or one that missed the start
   * event, comes to show the code rather than a button.
   */
  setProvider(provider: ProviderView): void {
    const pending = provider.lobstack.signIn ?? null;
    const phase = this.getSnapshot().engineSignIn;
    const adopt = pending && phase.kind !== 'starting';
    this.set(adopt ? { provider, engineSignIn: afterStarted(phase, pending) } : { provider });
  }

  setEngineSignIn(engineSignIn: SignInPhase): void {
    this.set({ engineSignIn });
  }

  setConnectors(connectors: Connector[]): void {
    this.set({ connectors });
  }

  setCatalog(catalog: ConnectorCatalogEntry[]): void {
    this.set({ catalog });
  }

  setRepos(repos: Repo[]): void {
    this.set({ repos, reposLoaded: true });
  }

  setSkills(skills: Skill[]): void {
    this.set({ skills });
  }

  setTriggers(triggers: Trigger[]): void {
    this.set({ triggers });
  }

  dismissIssued(triggerId: Id): void {
    this.set({ issuedUrls: this.#state.issuedUrls.filter((i) => i.triggerId !== triggerId) });
  }

  setTriggerCatalog(triggerCatalog: TriggerCatalogInfo[]): void {
    this.set({ triggerCatalog });
  }

  setRoutines(routines: Routine[]): void {
    this.set({ routines });
  }

  toast(level: Toast['level'], message: string, action?: ToastAction, mark?: Toast['mark']): void {
    /*
     * The same words twice is one toast, shown longer. Approving five cards
     * in a row stacked five identical "Approved…" notices over the next card's
     * Deny button; now the one already showing stays up for another six
     * seconds. A toast with a button is never merged: its action is its own.
     */
    const same = action
      ? undefined
      : this.#state.toasts.find((t) => !t.action && t.level === level && t.message === message);
    if (same) {
      const timer = this.#toastTimers.get(same.id);
      if (timer) {
        clearTimeout(timer);
        this.#toastTimers.set(
          same.id,
          setTimeout(() => this.dismissToast(same.id), TOAST_MS),
        );
      }
      return;
    }
    this.#toastSeq += 1;
    const id = `t${this.#toastSeq}`;
    this.set({
      toasts: [...this.#state.toasts, { id, level, message, ...(action ? { action } : {}), ...(mark ? { mark } : {}) }],
    });
    // Errors stay until the user dismisses them; they are the ones worth reading.
    if (level !== 'error') {
      this.#toastTimers.set(
        id,
        setTimeout(() => this.dismissToast(id), TOAST_MS),
      );
    }
  }

  dismissToast(id: string): void {
    const timer = this.#toastTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.#toastTimers.delete(id);
    }
    this.set({ toasts: this.#state.toasts.filter((t) => t.id !== id) });
  }

  /* --------------------------- server events -------------------------- */

  /**
   * Every server event lands here. Each branch patches the smallest thing it
   * can get away with -- nothing refetches, nothing rebuilds a list it did not
   * have to.
   */
  handle<E extends EventName>(event: E, data: EventPayloads[E]): void {
    switch (event) {
      case 'agents.paused':
        this.set({ agentsPaused: (data as EventPayloads['agents.paused']).on });
        break;
      case 'lock.changed':
        // Opening is `boot`'s to say, once this window has caught up.
        if ((data as EventPayloads['lock.changed']).locked) this.set({ locked: true });
        return;
      case 'message.delta':
        this.#onDelta(data as EventPayloads['message.delta']);
        return;
      case 'message.created': {
        const payload = data as EventPayloads['message.created'];
        this.#onMessageCreated(payload.message, payload.attachments);
        return;
      }
      case 'message.updated':
        this.#onMessageUpdated((data as EventPayloads['message.updated']).message);
        return;
      case 'run.updated':
        this.#onRun((data as EventPayloads['run.updated']).run);
        return;
      case 'step.created':
      case 'step.updated': {
        const d = data as EventPayloads['step.created'];
        this.#onStep(d.step, d.toolCall);
        return;
      }
      case 'approval.requested':
        this.#onApproval((data as EventPayloads['approval.requested']).approval, true);
        return;
      case 'approval.resolved':
        this.#onApproval((data as EventPayloads['approval.resolved']).approval, false);
        return;
      case 'workspace.updated': {
        const d = data as EventPayloads['workspace.updated'];
        this.set({ workspaces: d.workspaces, activeWorkspaceId: d.activeId });
        return;
      }
      case 'presence.updated': {
        const presence: Record<Id, BotPresence> = {};
        for (const p of (data as EventPayloads['presence.updated']).presence) {
          presence[p.botId] = p;
        }
        this.set({ presence });
        return;
      }
      case 'bot.updated': {
        const { bot } = data as EventPayloads['bot.updated'];
        this.set({ bots: upsert(this.#state.bots, bot) });
        return;
      }
      case 'connector.updated': {
        const { connector } = data as EventPayloads['connector.updated'];
        this.set({ connectors: upsert(this.#state.connectors, connector) });
        return;
      }
      case 'repo.updated': {
        const { repo } = data as EventPayloads['repo.updated'];
        this.set({ repos: upsert(this.#state.repos, repo) });
        return;
      }
      case 'skill.updated': {
        const { skill } = data as EventPayloads['skill.updated'];
        this.set({ skills: upsert(this.#state.skills, skill) });
        return;
      }
      case 'skill.removed': {
        const { skillId } = data as EventPayloads['skill.removed'];
        this.set({ skills: this.#state.skills.filter((s) => s.id !== skillId) });
        return;
      }
      case 'routine.missed': {
        const { misses } = data as EventPayloads['routine.missed'];
        this.set({ missedRoutines: misses });
        return;
      }
      case 'routine.updated': {
        const { routine } = data as EventPayloads['routine.updated'];
        this.set({ routines: upsert(this.#state.routines, routine) });
        return;
      }
      case 'trigger.updated': {
        const { trigger } = data as EventPayloads['trigger.updated'];
        this.set({ triggers: upsert(this.#state.triggers, trigger) });
        return;
      }
      case 'trigger.issued': {
        const issued = data as EventPayloads['trigger.issued'];
        this.set({
          issuedUrls: [...this.#state.issuedUrls.filter((i) => i.triggerId !== issued.triggerId), issued],
        });
        this.toast('info', `An agent set up “${issued.name}”. Its webhook address is on the Events page, shown once.`);
        break;
      }
      case 'routine.removed': {
        const { routineId } = data as EventPayloads['routine.removed'];
        this.set({ routines: this.#state.routines.filter((r) => r.id !== routineId) });
        break;
      }
      case 'trigger.removed': {
        const { triggerId } = data as EventPayloads['trigger.removed'];
        this.set({
          triggers: this.#state.triggers.filter((t) => t.id !== triggerId),
          issuedUrls: this.#state.issuedUrls.filter((i) => i.triggerId !== triggerId),
        });
        return;
      }
      case 'thread.updated': {
        const { thread } = data as EventPayloads['thread.updated'];
        if (this.#state.thread?.id === thread.id) this.set({ thread });
        return;
      }
      /* Made or changed, here or in another window: the rail, the header and the channel page all read this list. */
      case 'channel.updated': {
        const { channel } = data as EventPayloads['channel.updated'];
        this.putChannel(channel);
        return;
      }
      /*
       * A bot put a file in the thread.
       *
       * This was `return;` -- an empty no-op -- for the whole life of the
       * feature. The table, the type, this event and `ThreadView.artifacts`
       * all existed and were wired end to end to a handler that did nothing,
       * which is why `store.artifacts.create()` had exactly one caller in the
       * repository and it was a test.
       */
      case 'artifact.created': {
        const { artifact } = data as EventPayloads['artifact.created'];
        if (!artifact.messageId) return;
        /* Only if the message is in the thread on screen. An artifact for a
           thread nobody is looking at is picked up by its own load. */
        if (!this.#messages.has(artifact.messageId)) return;
        const held = this.#artifacts.get(artifact.messageId) ?? [];
        if (held.some((a) => a.id === artifact.id)) return;
        /* A new array, not a push: the old one is the reference a rendered
           message is still holding, and mutating it renders nothing. */
        this.#artifacts.set(artifact.messageId, [...held, artifact]);
        this.#emitMessage(artifact.messageId);
        return;
      }
      /*
       * Another window changed the engine.
       *
       * Both fields have to move together. `engine` alone would leave the
       * sign-in gate showing the old engine's instructions, and `auth` alone
       * would leave Settings naming an engine that is no longer running. The
       * stored view is re-read separately -- this event does not carry it,
       * because the key hints in it are not something to broadcast on every
       * switch.
       */
      case 'provider.changed': {
        const d = data as EventPayloads['provider.changed'];
        this.set({ engine: d.engine, auth: d.auth });
        return;
      }
      /* A sign-in started here or in another window: show its code. */
      case 'provider.signInStarted': {
        const d = data as EventPayloads['provider.signInStarted'];
        const phase = this.getSnapshot().engineSignIn;
        // This window's own press is answered by the RPC, which knows whether
        // the browser opened; the event must not race it back to plain waiting.
        if (phase.kind !== 'starting') this.set({ engineSignIn: afterStarted(phase, d) });
        return;
      }
      case 'provider.signInResult': {
        const d = data as EventPayloads['provider.signInResult'];
        this.set({ engineSignIn: afterResult(this.getSnapshot().engineSignIn, d) });
        return;
      }
      case 'account.changed': {
        this.set({ account: data as EventPayloads['account.changed'] });
        return;
      }
      case 'phone.updated': {
        this.set({ phone: (data as EventPayloads['phone.updated']).phone });
        return;
      }
      case 'notice': {
        const n = data as EventPayloads['notice'];
        this.toast(n.level, n.message);
        return;
      }
      case 'share.updated': {
        this.set({ sharing: data as EventPayloads['share.updated'] });
        return;
      }
      default:
        return;
    }
  }

  /**
   * The hot path. One Map write and one targeted notification -- no new state
   * object, so nothing else in the app re-renders.
   */
  #onDelta(d: EventPayloads['message.delta']): void {
    const current = this.#messages.get(d.messageId);
    if (!current) return;
    this.#messages.set(d.messageId, { ...current, bodyMd: current.bodyMd + d.text });
    this.#emitMessage(d.messageId);
  }

  /**
   * Idempotent by id.
   *
   * `message.send` returns the pending bot bubble in its response, and the
   * daemon also broadcasts `message.created` for that same id -- whichever
   * arrives second must not undo the first. Two things follow: the id is only
   * appended once, and a body already being streamed is never replaced by the
   * empty body the bubble was created with.
   */
  #onMessageCreated(message: Message, attachments?: Attachment[]): void {
    if (attachments && attachments.length > 0) {
      // Set before the message, so a component that re-renders on the message
      // finds the attachments already there rather than one frame later.
      this.#attachments.set(message.id, attachments);
    }
    const existing = this.#messages.get(message.id);
    const next =
      existing && existing.bodyMd.length > message.bodyMd.length
        ? { ...message, bodyMd: existing.bodyMd }
        : message;
    this.#messages.set(message.id, next);
    this.#emitMessage(message.id);
    if (this.#state.thread?.id !== message.threadId) return;
    if (this.#state.messageIds.includes(message.id)) return;
    this.set({ messageIds: [...this.#state.messageIds, message.id] });
  }

  #onMessageUpdated(message: Message): void {
    this.#messages.set(message.id, message);
    this.#emitMessage(message.id);
  }

  /**
   * A run in the open thread always keeps a detail, even before anyone expands
   * it: a run started from the composer is announced by `run.updated` and its
   * `step.created` events follow immediately, so the trace needs somewhere to
   * accumulate from the first step.
   */
  #onRun(run: Run): void {
    const inThread = this.#state.thread?.id === run.threadId;
    const patch: Partial<AppState> = {};
    if (inThread) patch.runs = upsert(this.#state.runs, run);
    const liveRuns = withRuns(this.#state.liveRuns, [run]);
    if (liveRuns !== this.#state.liveRuns) patch.liveRuns = liveRuns;

    const detail = this.#state.runDetails[run.id];
    if (detail) {
      patch.runDetails = { ...this.#state.runDetails, [run.id]: { ...detail, run } };
    } else if (inThread) {
      patch.runDetails = {
        ...this.#state.runDetails,
        [run.id]: { run, steps: [], toolCalls: [] },
      };
    }
    if (Object.keys(patch).length > 0) this.set(patch);
  }

  #onStep(step: Step, toolCall: ToolCall | null): void {
    // A step for a run this client has never heard of belongs to another
    // thread; there is nothing on screen for it to change.
    const detail =
      this.#state.runDetails[step.runId] ??
      (() => {
        const run = this.#state.runs.find((r) => r.id === step.runId);
        return run ? { run, steps: [], toolCalls: [] } : undefined;
      })();
    if (!detail) return;
    const steps = upsert(detail.steps, step).sort((a, b) => a.ordinal - b.ordinal);
    const toolCalls = toolCall ? upsert(detail.toolCalls, toolCall) : detail.toolCalls;
    this.set({
      runDetails: { ...this.#state.runDetails, [step.runId]: { ...detail, steps, toolCalls } },
    });
  }

  #onApproval(approval: Approval, requested: boolean): void {
    const pending =
      approval.state === 'pending'
        ? upsert(this.#state.pendingApprovals, approval)
        : this.#state.pendingApprovals.filter((a) => a.id !== approval.id);

    const patch: Partial<AppState> = { pendingApprovals: pending };
    if (approval.state !== 'pending') {
      // Newest first, and idempotent by id: the same decision arriving as an
      // event and again in the next history read must appear once.
      patch.recentDecisions = [
        approval,
        ...this.#state.recentDecisions.filter((a) => a.id !== approval.id),
      ].slice(0, DECISION_MEMORY);
    }
    if (this.#state.thread?.id === approval.threadId) {
      patch.threadApprovals = upsert(this.#state.threadApprovals, approval);
    }
    this.set(patch);
    if (requested && this.#state.thread?.id !== approval.threadId) {
      const bot = this.#state.bots.find((b) => b.id === approval.botId);
      this.toast('warn', `${bot?.name ?? 'An agent'} needs a decision: ${approval.intention}`, undefined, 'asks');
    }
  }
}

/* ------------------------------------------------------------------ */
/* Selectors                                                           */
/* ------------------------------------------------------------------ */

/**
 * The repositories, or null while the list has not arrived.
 *
 * For any question where "not in the list" would mean "gone" -- readiness, a
 * bound bot's chip -- so an empty list the store started with is never read
 * as the daemon saying there are none.
 */
export function knownRepos(state: AppState): Repo[] | null {
  return state.reposLoaded ? state.repos : null;
}

export function botById(state: AppState, id: Id | null | undefined): Bot | undefined {
  if (!id) return undefined;
  return state.bots.find((b) => b.id === id);
}

export function channelById(state: AppState, id: Id | null | undefined): Channel | undefined {
  if (!id) return undefined;
  return state.channels.find((c) => c.id === id);
}

export function presenceFor(state: AppState, botId: Id): BotPresence {
  return (
    state.presence[botId] ?? {
      botId,
      state: 'idle',
      pendingApprovals: 0,
      activeRuns: 0,
      spendMtdUsd: 0,
      budgetPaused: false,
    }
  );
}

/**
 * What the rail badge counts: things that will not move without the user.
 *
 * `needs_you` was missing from this, and it is the case the docstring was
 * written for. A run that stopped short and named what it was waiting on set
 * the bot to `needs_you` and counted zero here -- so the one state that means
 * "this will not move without you" was the one the badge did not show. A bot
 * with a pending approval still counted, because `pendingApprovals` caught it;
 * a bot waiting on an answer did not.
 */
export function waitingCount(state: AppState, botId: Id): number {
  const p = presenceFor(state, botId);
  const stalled = p.state === 'stuck' || (p.state === 'needs_you' && p.pendingApprovals === 0);
  return p.pendingApprovals + (stalled ? 1 : 0) + (p.budgetPaused ? 1 : 0);
}

export function totalPending(state: AppState): number {
  return state.pendingApprovals.length;
}

/** The channels proper, in creation order. DMs are the rail's bot rows. */
export function realChannels(state: AppState): Channel[] {
  return state.channels.filter((c) => c.kind === 'channel' && !c.archived);
}

/**
 * The team an agent works in, by its channel (raw name): the conversation's
 * own team when it is one, else the first team it is in, else none. For
 * "Ledger · Finance" on an approval and a receipt.
 */
export function teamChannelOf(state: AppState, botId: Id, channelId?: Id | null): Channel | null {
  const here = channelId ? channelById(state, channelId) : undefined;
  if (here?.kind === 'channel') return here;
  return realChannels(state).find((c) => c.memberBotIds.includes(botId)) ?? null;
}

/** The bots in a channel, in the order the workspace lists them. */
export function channelMembers(state: AppState, channel: Channel | undefined): Bot[] {
  if (!channel) return [];
  return state.bots.filter((b) => channel.memberBotIds.includes(b.id));
}

export function dmChannelFor(state: AppState, botId: Id): Channel | undefined {
  return state.channels.find((c) => c.kind === 'dm' && c.memberBotIds.includes(botId));
}

/** The bot the rail should highlight for the current view. */
export function activeBotId(state: AppState): Id | null {
  if (state.view.kind !== 'thread') return null;
  return state.thread?.botId ?? null;
}

export function runsForMessage(state: AppState, messageId: Id): Run | undefined {
  return state.runs.find((r) => r.messageId === messageId);
}

/** Which bots currently name this connector. Used before removing one. */
export function botsUsingConnector(state: AppState, connectorId: Id): Bot[] {
  return state.bots.filter((b) => b.connectorIds.includes(connectorId));
}
