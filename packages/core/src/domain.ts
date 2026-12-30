import type { AgentAccess } from './agentAccess.js';
import type { TeamPlay } from './teams.js';
import type { CatchUpPolicy, WorkflowStep } from './canvas.js';
import type { RouteDecision } from './router.js';
import type { Effort } from './effort.js';
import type { RunOutcome } from './outcomes.js';
import type { BotRouting, RouteInfo, RoutingConstraints } from './modelRouting.js';
import type { ApprovalRule } from './approvalRules.js';
/**
 * Domain model for the harness.
 *
 * These are the persisted entities and the vocabulary the whole system speaks.
 * Deliberately Slack-shaped: workspace -> channel -> thread -> message, with a
 * `run` hanging off a message so an agent execution renders inline in the
 * conversation instead of in a separate "jobs" screen.
 *
 * Nothing in here imports a vendor SDK. That is the point.
 */

import type { ArgCheck, CostBasis } from './runtime.js';

export type Id = string;
export type IsoDate = string;

/* ------------------------------------------------------------------ */
/* Workspace                                                           */
/* ------------------------------------------------------------------ */

export interface Workspace {
  id: Id;
  name: string;
  /** Free-form facts every bot in the workspace can read. Markdown. */
  knowledgeMd: string;
  /**
   * The most memory -- a bot's notes plus this workspace's knowledge -- one
   * system prompt may carry, in characters. See `fitMemory` in prompt.ts.
   */
  memoryBudgetChars: number;
  /**
   * A PNG or JPEG data URL, or null. Set at the top of every exported
   * document. See logo.ts.
   */
  logo: string | null;
  /**
   * Who this workspace's runs are billed to: a client name, "Acme". Every run
   * records the client it was for, and on the Lobstack engine each model call
   * carries it to the Gateway as the client tag. Null for none. A bot can name
   * its own instead: `Bot.billTo`. See clients.ts.
   */
  billTo: string | null;
  /**
   * How long a conversation is kept after its last message, in days, before
   * its words are cleared (what it cost and the files it made stay). Null or
   * absent: forever. Everything stays on this computer either way.
   */
  historyRetentionDays?: number | null;
  /**
   * How long runs of Astac agents are kept to try new versions on, in days:
   * 0 for not at all, null until the person clears them. They hold what the
   * agent read, stay on this computer, and never outlive `historyRetentionDays`.
   */
  astacRunsDays?: number | null;
  /**
   * Let the bot's light model route messages the rules are unsure of (E6).
   * Off by default: it is a model call on every such message.
   */
  routeWithModel?: boolean;
  /** Settings → Labs: bots may use this computer's apps (E8.2). Off by default. */
  labsDesktop?: boolean;
  /** The apps a bot may use when Labs is on, by name. Empty: none. */
  desktopApps?: string[];
  /** Settings → Labs: bots may hold a wallet and pay (Monad testnet). Off by default. */
  labsPayments?: boolean;
  /**
   * Settings → Labs: "Bots that learn". On by default: in phase 1 it only
   * measures (each bot's scorecard), on this computer. Migration 42.
   */
  labsLearning?: boolean;
  /**
   * Settings → Labs → "Bots that learn" → "Suggest improvements": after work,
   * a bot looks back and proposes what it learned, for a person to keep or
   * reject. On by default. Migration 43.
   */
  labsLearningImprovements?: boolean;
  /**
   * Settings → Labs → "Bots that learn" → "Let bots earn autonomy": a bot that
   * keeps getting a clean yes for the same call offers to stop asking
   * (autonomy.ts). On by default. Off: no offers; kept permissions keep
   * working until revoked. Migration 45.
   */
  labsLearningAutonomy?: boolean;
  /**
   * Settings › AI Engine › Model routing: the limits every agent starts from
   * -- allowed companies and models, a fallback order, a price limit per call
   * (modelRouting.ts). An agent can tighten them, never widen them. Null or
   * absent: no limits. Migration 49.
   */
  modelRouting?: RoutingConstraints | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Bots                                                                */
/* ------------------------------------------------------------------ */

/**
 * How a bot handles a tool call that wants to change something.
 *
 * `readOnly` is decided by the runtime adapter, not by us guessing from the
 * tool name -- the Copilot permission request carries a `readOnly` flag for MCP
 * tools and a `kind` discriminator ("read" | "write" | "shell" | "mcp" | ...)
 * for everything else.
 */
export type ApprovalPolicy =
  /** Every tool call, including reads, waits for a human. Paranoid mode. */
  | 'ask_always'
  /** Reads run free; anything that writes, executes or spends waits. Default. */
  | 'ask_on_write'
  /** Nothing waits. For trusted, well-scoped bots on a schedule. */
  | 'auto';

export type PresenceState = 'idle' | 'working' | 'needs_you' | 'stuck';

/**
 * Which model to use for which kind of step.
 *
 * The 10x cost gap between a light and a heavy model is the whole argument for
 * routing, so this is a first-class field rather than a setting buried in a
 * config file.
 */
export interface ModelPolicy {
  /** Does the real work: reasoning, writing, deciding. */
  primary: string;
  /** Triage, summarising, title generation, routine distillation. */
  light: string;
  /** Optional: reserved for explicit planning turns. Falls back to primary. */
  heavy?: string;
}

export interface Bot {
  id: Id;
  workspaceId: Id;
  name: string;
  /**
   * The bot's picture: null for the mascot colour chosen from its id, `stock:<id>`
   * for a stock character, or a small `data:` image the person uploaded. See
   * `avatars.ts` for why an upload is inline and how it is checked.
   */
  avatar: string | null;
  /** One line the user writes: "handles inbound support triage". */
  role: string;
  /** Base instructions. Composed with profileMd and workspace knowledge. */
  systemPrompt: string;
  /**
   * The bot's durable memory, as plain Markdown the user can read and edit.
   * Corrections land here. Deliberately not a hidden vector store.
   */
  profileMd: string;
  modelPolicy: ModelPolicy;
  /** Connector ids this bot may use. Empty array means none. */
  connectorIds: Id[];
  /**
   * Skill ids whose instructions are folded into this bot's system prompt.
   *
   * Per-bot rather than per-workspace, and deliberately: a skill is a capability
   * of one agent, the same way a connector is. A workspace-wide skill would be
   * ambient knowledge every bot pays for on every turn, which is what
   * `Workspace.knowledgeMd` already is and is the reason it is used sparingly.
   */
  skillIds: Id[];
  approvalPolicy: ApprovalPolicy;
  /** Pause the bot when its month-to-date spend exceeds this, in USD. 0 = no cap. */
  budgetUsd: number;
  /**
   * The repository this bot works in, if any.
   *
   * One repo, not many, and on the bot rather than the channel: "the bot that
   * looks after this codebase" is how people describe the thing they want, and
   * a bot with two checkouts has to be told which one every turn. A second repo
   * is a second bot, which is also how a team does it.
   *
   * Null for every bot that is not a coding bot, which is most of them. The
   * `shell` tool is offered only when this is set, so a support-triage bot
   * cannot run a command by accident or by persuasion.
   */
  repoId: Id | null;
  /**
   * The client this bot's runs are billed to, in place of the workspace's.
   * Null means the workspace's `billTo` applies. See clients.ts.
   */
  billTo: string | null;
  /**
   * The thinking dial's default for this bot: Quick, Deliberate or Deep (see
   * effort.ts). Null or absent: Deliberate, which is how every bot ran before
   * the dial existed. A person can pick another for one message.
   */
  thinkingDefault?: Effort | null;
  /**
   * Whether this bot reviews its work and suggests improvements, and writes
   * episodes (bots that learn, step 2). On by default. Migration 43; absent
   * from older daemons, which reads as on.
   */
  learningEnabled?: boolean;
  /** The most this bot may spend on learning a day, in USD. $0.05 by default. Migration 43. */
  learningBudgetUsd?: number;
  /** Whether this bot may offer to stop asking for calls it has earned (step 4). On by default. Migration 45. */
  autonomyEnabled?: boolean;
  /**
   * How this agent picks its model: a preset, and limits tighter than the
   * workspace's (modelRouting.ts). The preset is also written into
   * `modelPolicy`, which is what runs read. Null or absent: the policy as it
   * is, no limits of its own. Migration 49.
   */
  routing?: BotRouting | null;
  /**
   * What runs this agent (agentRuntime.ts). Null or absent: the workspace's
   * runtime -- Lobstack, GitHub Copilot or your own key, whichever Settings ›
   * Runtime has. `acp:<id>` (outsideAgent.ts): another agent program, Claude
   * Code or Codex say, signed in with the person's own account.
   *
   * Before migration 60 such an agent was picked as its "model":
   * `modelPolicy.primary` held `acp:<id>`. That spelling is still read (and
   * moved here) wherever a bot is read, and still written on the sync and
   * pack wires so an older Lobstack keeps understanding it.
   */
  runtime?: string | null;
  /**
   * Exceptions to `approvalPolicy`, in order: the first that matches a call
   * decides it (approvalRules.ts). Allow can never pass a hard stop (money,
   * publishing, the computer, setup, memory, triggers, unattended commands and
   * clicks); Ask and Don't allow apply everywhere. Migration 48; absent from
   * an older daemon, which reads as no rules.
   */
  approvalRules?: ApprovalRule[];
  /**
   * Connector tools turned off for this agent, as `server/tool` (the spelling
   * a routine's allow-list uses). Left out of the run's toolset, and refused
   * at the approval gate as well. Migration 48; absent reads as none.
   */
  toolsOff?: string[];
  /** What on this computer it can use (agentAccess.ts). Migration 63; absent reads as `DEFAULT_ACCESS`. */
  access?: AgentAccess;
  /** Stopped by the person: it takes no job and none of its automations run until they resume it. Migration 63. */
  paused?: boolean;
  archived: boolean;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/**
 * Who set a run going — which is not the same question as who it acts for.
 *
 * A routine asserts its owner and a handoff asserts the person who started the
 * conversation, so "whose authority" alone cannot say whether anybody was
 * *there*. An interactive run has someone watching who will notice a wrong tool
 * call; the others do not, and those are the ones worth being able to find
 * afterwards.
 *
 *   person   — a human message in a thread somebody has open
 *   routine  — a schedule fired. Nobody is watching, by definition
 *   handoff  — a bot sent work away into a private thread. A person began the
 *              chain hours ago and is not reading this one
 *   dispatch — a bot asked a colleague in the thread. Visible, but the turn was
 *              not started by a person
 *   event    — something outside the workspace arrived: a webhook matched a
 *              trigger the user declared. Nobody is there, ever -- see
 *              `Trigger`, which has no attended mode and cannot be given one
 *
 * `unattended` is the narrower fact the approval policy turns on and is true
 * for `routine` and for `event`. This is the wider one, and it is what makes "show me what
 * happened while nobody was looking" answerable.
 */
export type Initiator = 'person' | 'routine' | 'handoff' | 'dispatch' | 'event';

/**
 * The same values, at runtime, for narrowing a stored string.
 *
 * WHY THIS IS HERE AND NOT IN THE STORE. It was in the store, as its own literal
 * array, and adding `'event'` to the union above did not add it there -- so an
 * event run was written to the database correctly and read back as `'person'`,
 * because `toInitiator` falls back rather than throwing. Silent, and it would
 * have made "show me what happened while nobody was looking" quietly wrong about
 * the one kind of run nobody is ever looking at.
 *
 * One declaration now, with the assertion below, so the next value added to the
 * union cannot compile until this list has it too.
 */
export const INITIATORS = ['person', 'routine', 'handoff', 'dispatch', 'event'] as const;

/*
 * Both directions, deliberately. The first catches a value in the list that is
 * not in the union; the second catches a value in the union that is missing from
 * the list, which is the failure that actually happened.
 */
/** No value in the list that is not in the union. */
const _initiatorsAreValid: readonly Initiator[] = INITIATORS;
/**
 * No value in the union that is missing from the list -- assigning the UNION to
 * the list's member type, which is the direction that fails when the list is
 * short. The obvious spelling is the other way round and proves nothing: a
 * shorter list is still assignable to the wider union, which is why the first
 * version of this assertion passed with `'event'` missing.
 */
const _initiatorsAreComplete: (typeof INITIATORS)[number] = null as unknown as Initiator;
void _initiatorsAreValid;
void _initiatorsAreComplete;

/**
 * Was anybody actually there?
 *
 * Two ways to answer no, and both matter:
 *
 *   - nothing a person started. A schedule fired, or a bot handed work into a
 *     thread nobody has open.
 *   - nobody decided it. The policy settled the approval on its own -- because
 *     the bot is on `auto`, or because an unattended run refuses by default.
 *
 * One clause would miss half the cases. A person's own message to a bot on
 * `auto` is started by a person and decided by nothing; a routine that stops
 * and asks is started by nothing and decided by a person.
 */
export function wasWatched(a: Pick<Approval, 'initiator' | 'decidedBy'>): boolean {
  return a.initiator === 'person' && a.decidedBy !== 'policy';
}

/* ------------------------------------------------------------------ */
/* Repositories                                                        */
/* ------------------------------------------------------------------ */

/** Where a clone is in its life. `error` keeps the reason; nothing retries silently. */
export type RepoState = 'pending' | 'cloning' | 'ready' | 'error';

/**
 * A git repository a bot can work in.
 *
 * The clone lives at `<dataDir>/repos/<id>/git`, and each thread that touches
 * it gets its own `git worktree` beneath it. There is no `worktree` table:
 * git already tracks worktrees and `git worktree list` is the authority, so a
 * second copy of that fact here could only ever disagree with it.
 *
 * `credentialKey` names an entry in the vault rather than holding a token, for
 * the same reason connector secrets do — this row is read into memory, logged
 * around, and sent to the client.
 */
/**
 * Where a repository's history lives, and therefore how a checkout is made.
 *
 * `clone` — an https remote somewhere else. The app keeps its own bare clone
 *   and cuts worktrees from that, so nothing it does can reach the copy on
 *   your disk.
 * `local` — a folder on this machine that IS a git repository. There is
 *   nothing to clone: the worktree is cut from YOUR repository, so the
 *   `lob/<thread>` branch appears in it and you can read, merge or delete it
 *   with ordinary git. The worktree directory still lives in the app's data
 *   dir, so your working copy is untouched exactly as before.
 *
 * Explicit rather than inferred from the shape of `remoteUrl`. The two are
 * handled differently in four places, and "does this look like a path" is the
 * kind of test that is right until somebody's directory is called `https:`.
 */
export type RepoKind = 'clone' | 'local';

export const REPO_KINDS: readonly RepoKind[] = ['clone', 'local'];

/**
 * What a repo's shell may reach by default, as `host:port`.
 *
 * WHY THERE IS A DEFAULT AT ALL, AND WHY IT IS THIS ONE. A jail that starts
 * empty is a repo whose `npm test` fails on the first install, so the first
 * thing anybody does is turn it off -- and a security control everybody turns
 * off is worse than none, because the setting then reads as optional. This is
 * the set a build actually needs: the package registries and the two GitHub
 * hosts a checkout fetches from. Nothing else.
 *
 * HOST AND PORT TOGETHER, ALWAYS. `github.com` on its own would permit 22 and
 * 25 as readily as 443 -- ssh out and mail out from a machine running somebody
 * else's postinstall script. `netjail` matches these exactly and does no
 * wildcarding, which is deliberate and is why `DomainPolicy` from the browser
 * package is NOT reused here: it normalises a port away, because a browser
 * speaks https and a shell speaks anything.
 */
export const DEFAULT_SHELL_NETWORK_ALLOW: readonly string[] = [
  'registry.npmjs.org:443',
  'registry.yarnpkg.com:443',
  'pypi.org:443',
  'files.pythonhosted.org:443',
  'crates.io:443',
  'static.crates.io:443',
  'proxy.golang.org:443',
  'github.com:443',
  'codeload.github.com:443',
  'objects.githubusercontent.com:443',
  'raw.githubusercontent.com:443',
];

export interface Repo {
  id: Id;
  workspaceId: Id;
  /** Short name, unique per workspace. What a person calls it. */
  name: string;
  kind: RepoKind;
  /**
   * The https remote for a `clone`, or the absolute folder path for a `local`.
   * ssh is not supported for a remote: there is no agent to hold a key.
   */
  remoteUrl: string;
  defaultBranch: string;
  /** Vault key holding the access token, or null for a public repo. */
  credentialKey: string | null;
  /**
   * Hosts this repo's shell may reach, as `host:port`. Null means NO JAIL.
   *
   * Null and `[]` are different and the difference is the whole point. Null is
   * "the command gets the network exactly as the signed-in user has it", which
   * is what every build did before this existed. `[]` is "a jail that permits
   * nothing". Collapsing them would make an unconfigured repo silently
   * unrestricted, which is how `allowNetwork` came to have no producer at all --
   * `netjail.ts` was complete, tested, and never once called in production,
   * while `tasks/todo.md` ticked "network policy per repo, defaulting to deny".
   *
   * Only enforced where `bwrap` exists, which is Linux. On Windows and macOS
   * there is no jail to build and the shell result says `network: "unavailable"`
   * rather than implying one. That is reported, never papered over.
   */
  networkAllow: string[] | null;
  state: RepoState;
  /** Why the clone failed, verbatim. Null unless `state` is `error`. */
  error: string | null;
  lastFetchedAt: IsoDate | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Skills                                                             */
/* ------------------------------------------------------------------ */

/**
 * An Agent Skill: a SKILL.md, stored.
 *
 * The contrast with `Connector` is the whole point and is worth stating where
 * both are declared. A connector holds auth config and a credential reference,
 * is bound to an account, and is worthless as text. A skill holds Markdown, has
 * no credential, and is worth exactly its text — you can paste it into another
 * agent and it works there. One grants access; the other teaches.
 *
 * Which is why nothing here touches the vault, the network, or the engine. A
 * skill works identically on `copilot`, `mock` and `lobstack`, because it is
 * prompt content and every engine has a prompt.
 */
export interface Skill {
  id: Id;
  workspaceId: Id;
  /** Directory name from the frontmatter `name`. Unique within a workspace. */
  slug: string;
  /** Human title, for the list. Falls back to the slug. */
  title: string;
  /** What it does and when to use it. The line the model matches on. */
  description: string;
  /** The SKILL.md body: everything below the frontmatter. */
  body: string;
  version: string;
  author: string;
  license: string;
  category: string;
  tags: string[];
  /** How it arrived. Shown in the list so a user can tell a paste from a folder. */
  source: SkillSource;
  /** For `folder`, the path it was read from, so it can be re-read. Else null. */
  sourcePath: string | null;
  /**
   * For `source: 'thread'`, the conversation it was distilled from. Else null.
   *
   * Mirrors `Routine.sourceThreadId` for the same reason: a skill somebody
   * pasted from the internet and a skill the product itself wrote down after
   * watching a run are different kinds of evidence, and only one of them
   * points back at a transcript a person can go re-read.
   */
  sourceThreadId: Id | null;
  /**
   * The number of the `SkillVersion` whose words are in `body` (migration 44).
   * Null only on a row an older daemon wrote after the backfill.
   */
  currentVersion: number | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/**
 * Who or what made a version of a skill. `user` is a person saving in the
 * editor or pasting a SKILL.md; `distill` is a bot writing one down (Save as
 * skill, `save_skill`); `import` is the backfill, a starter, a pack or a shared
 * workspace; `restore` is Restore this version; `improvement` is a kept
 * suggestion (bots that learn, the join with step 2).
 */
export type SkillVersionSource = 'user' | 'distill' | 'import' | 'improvement' | 'restore';

/**
 * One saved state of a skill's words. History never rewrites: a restore is a
 * new version that copies an old one. Local only -- shared workspaces sync the
 * current body, never this history.
 */
export interface SkillVersion {
  id: Id;
  skillId: Id;
  /** 1, 2, 3... per skill. Unique with `skillId`. */
  n: number;
  title: string;
  description: string;
  body: string;
  createdAt: IsoDate;
  /** A person's name, a bot id, or null when nobody in particular (backfill, a pack). */
  createdBy: string | null;
  source: SkillVersionSource;
  /** The kept improvement this came from (step 2's `improvement` table). Null until the join. */
  improvementId: Id | null;
}

/**
 * How a skill got here.
 *
 * `starter` is the set a fresh workspace installs from `STARTER_SKILLS`, and it
 * is a fourth value rather than a reuse of `paste` because the Skills screen
 * prints this on every row. Labelling something the user never pasted as
 * "pasted" is a small lie on a screen whose whole job is provenance -- telling a
 * method somebody brought with them from one the product supplied. The column is
 * `TEXT`, so no migration: `rows.ts` validates against this list and falls back
 * to `paste`, which means an older client reading a newer row prints "pasted"
 * rather than breaking.
 */
export type SkillSource = 'paste' | 'folder' | 'thread' | 'starter';

/* ------------------------------------------------------------------ */
/* Channels, threads, messages                                         */
/* ------------------------------------------------------------------ */

export type ChannelKind = 'dm' | 'channel';

export interface Channel {
  id: Id;
  workspaceId: Id;
  kind: ChannelKind;
  /** For a DM this is the bot's name; for a channel, "#ops". */
  name: string;
  /** Bots that can see and be mentioned in this channel. */
  memberBotIds: Id[];
  /** A DM can't be archived -- it disappears with its bot instead. */
  archived: boolean;
  createdAt: IsoDate;
  /*
   * A channel as a team (tasks/2026-10-29-agent-channels.md). Migration 52.
   * Empty / null / false on a DM and on every channel made before it, which
   * is exactly how those behaved.
   */
  /** One or two sentences: what this team is for. */
  purpose: string;
  /** The team's shared notes: facts, decisions, open questions. Null until anything is written. */
  brief: ChannelBrief | null;
  /** Who coordinates and who answers when nobody stands out. Null: the first member. */
  leadBotId: Id | null;
  /** Members may offer to help with a message somebody else answered. */
  proactive: boolean;
  /** The lead's daily summary routine for this channel, when it is on. */
  digestRoutineId: Id | null;
  /** The jobs this team knows how to run (teams.ts). Migration 67. */
  plays: TeamPlay[];
}

/** The team fields of a channel nobody has set up as a team: how every channel was before migration 52. */
export const CHANNEL_TEAM_DEFAULTS: Pick<Channel, 'purpose' | 'brief' | 'leadBotId' | 'proactive' | 'digestRoutineId' | 'plays'> = {
  purpose: '',
  brief: null,
  leadBotId: null,
  proactive: false,
  digestRoutineId: null,
  plays: [],
};

/** A channel's shared brief: what every member reads before it answers there. */
export interface ChannelBrief {
  /** Pinned things true about this team's work. */
  facts: BriefItem[];
  /** What was decided. */
  decisions: BriefItem[];
  /** Open questions; resolved ones drop off. */
  questions: BriefItem[];
  updatedAt: IsoDate;
}

export interface BriefItem {
  id: Id;
  text: string;
  /**
   * 'person'; 'template' for a team template's starter note (team.create --
   * the person chose the template, so it is pinned like theirs, but it is
   * not something they wrote); or the id of the agent that wrote it.
   */
  by: 'person' | 'template' | Id;
  at: IsoDate;
  /** The message it came from, when it came from one. */
  messageId?: Id | null;
}

export type ThreadStatus = 'open' | 'archived';

export interface Thread {
  id: Id;
  channelId: Id;
  title: string;
  /**
   * The runtime's own session identifier, so a thread resumes after the
   * daemon restarts. Null until the first run starts.
   */
  runtimeSessionId: string | null;
  /**
   * The bot this conversation was OPENED for.
   *
   * Not an owner. In a DM it is the only participant and is what lets the
   * thread resume without anyone being addressed. In a channel it is merely who
   * went first: whoever is addressed answers, and two bots may hold sessions in
   * one thread at the same time. The orchestrator used to read this as
   * exclusive and refuse everyone else, which is what made a second @mention in
   * `#general` fail.
   */
  botId: Id;
  status: ThreadStatus;
  createdAt: IsoDate;
  lastActiveAt: IsoDate;
  /**
   * When the person declined to save this thread as a skill, or null if they
   * have not been asked or have not answered.
   *
   * Persisted rather than held in the client because the whole value of the
   * offer is that it is made once. A dismissal that lived in memory would
   * return on the next launch, which is the difference between a suggestion
   * and a nag. See `shouldSuggestSkill` in core for the rest of the rule.
   */
  skillHintDismissedAt: IsoDate | null;
  /**
   * When the workspace's history retention cleared this conversation's words,
   * or null. The thread stays listed (and its cost and files stay); its
   * messages read as cleared.
   */
  clearedAt?: IsoDate | null;
}

export type AuthorKind = 'human' | 'bot' | 'system';

/** Why a bot that was addressed did not run. */
export type DispatchRefusal =
  /** The exchange has been through too many bot hops with no person in it. */
  | 'depth'
  /** Too many bot-to-bot turns in this thread too quickly. */
  | 'cooldown'
  /** One run tried to set off too many others at once. */
  | 'fanout'
  /** A bot addressed itself. A loop with one participant. */
  | 'self'
  /** Nobody is watching, so nobody can read what was said or answer it. */
  | 'unattended'
  /** The bot could not be started: archived, budget-paused, already busy. */
  | 'unavailable'
  /**
   * The bot is later in a relay the person set up (see `Relay`): it starts on
   * its own, with this one's result, when this one finishes. Asking it now
   * would run it twice and pay for both.
   */
  | 'relay';

export const DISPATCH_REFUSALS: readonly DispatchRefusal[] = [
  'depth',
  'cooldown',
  'fanout',
  'self',
  'unattended',
  'unavailable',
  'relay',
];

export interface Message {
  id: Id;
  threadId: Id;
  authorKind: AuthorKind;
  /** Bot id when authorKind is 'bot'; 'user' for humans; 'system' otherwise. */
  authorId: string;
  bodyMd: string;
  /** Set when this message was produced by a handoff from another bot. */
  handoffFromBotId: Id | null;
  /**
   * Set on a bot's message when the bot addressed a colleague with it.
   *
   * `ask_teammate` writes the colleague's name into the body — "**@Ben** could
   * you check this" — and for a long time that was the only record that one
   * bot had spoken to another: a name inside a sentence, indistinguishable
   * from a bot that merely mentioned somebody. A handoff has always had
   * `handoffFromBotId` and a chip in the UI; the tool that is the point of the
   * product had nothing.
   *
   * So the ask is recorded here as a fact rather than as prose. Nothing reads
   * the body to find it, and "did a bot ask another bot" stops being a
   * question about text.
   */
  askedBotId: Id | null;
  /**
   * Set on the `system` notice posted when a bot was addressed and not called.
   *
   * The dispatcher's caps are the only thing between "bots can address each
   * other" and an exchange that runs until a budget stops it, and every one of
   * them already wrote a sentence into the thread. A sentence cannot be
   * counted, filtered or told apart from any other system line, so the
   * machine-readable half lives here.
   */
  refusal: { reason: DispatchRefusal; botId: Id } | null;
  /** The message this one replies to, for a threaded conversation. */
  parentId: Id | null;
  /**
   * How many bot hops produced this message.
   *
   * A human's message is 0. A bot message produced by a run that a depth-N
   * message triggered is N+1. The dispatcher refuses to invoke anyone once this
   * reaches its cap, which is the only thing standing between "bots can address
   * each other" and an exchange that runs until a monthly budget stops it.
   *
   * On the message rather than on the run, and in the database rather than in
   * memory, because a daemon restart must not hand a runaway conversation a
   * fresh allowance.
   */
  triggerDepth: number;
  createdAt: IsoDate;
  /**
   * When someone marked this message as a decision, or null. Decisions rank
   * first when past conversations are searched, so "the thing we decided last
   * week" finds the decision rather than the discussion around it.
   */
  decidedAt?: IsoDate | null;
  /** The delegated job this message is the card for (jobs.ts), or null. */
  jobId?: Id | null;
  /**
   * How the router read a person's message (router.ts): chat, delegate or
   * create. Null or absent for plain chat nobody routed, and for every
   * message from a bot. Migration 34.
   */
  route?: RouteDecision | null;
  /**
   * When a person's message named several agents: the order they take turns
   * in, and where each one is. Null for a message to one agent and for every
   * message from a bot. Migration 50.
   */
  relay?: Relay | null;
  /**
   * The question this message asks the person, when the agent asked with
   * choices (`ask_human`). The question is also the end of `bodyMd`, so the
   * message reads the same anywhere; this is what turns the choices into
   * buttons. Null for every other message. Migration 51.
   */
  ask?: MessageAsk | null;
  /**
   * Set on a member's part of a team run in a channel: the lead's message
   * this part belongs to. Such a message is drawn inside the lead's reply,
   * not in the flow. Null for every other message. Migration 52.
   */
  partOf?: Id | null;
}

/** A question an agent put to the person, with the answers it expects. */
export interface MessageAsk {
  question: string;
  /** 2-4 short answers, likeliest first. The person can always type their own. */
  choices: string[];
  /**
   * An agent offering to help, not a question blocking its work (agent
   * channels, step 5, channelOffer.ts): drawn quieter, and its "Not now" is
   * recorded without starting anyone. Absent on every other ask.
   */
  offer?: boolean;
}

/* ------------------------------------------------------------------ */
/* Relays: several agents, one after another                           */
/* ------------------------------------------------------------------ */

/**
 * One person's message to several agents, worked in turn.
 *
 * `@Prospecting find 50 leads and @Product Engineer plan what we build for
 * them` used to start both at once: the engineer planned against leads that did
 * not exist yet, asked the prospector for them, and both were billed for the
 * overlap. A relay runs the first agent, hands its finished reply to the next,
 * and so on. The order and each agent's part come from the message (relay.ts).
 *
 * Stored on the person's message, because that is what it belongs to and where
 * it is drawn: the steps under what was asked.
 */
export type RelayStepStatus =
  /** Not started: an agent before it is still working. */
  | 'waiting'
  | 'working'
  | 'done'
  /** Its run ended without finishing: failed, stopped, or blocked on someone. */
  | 'failed'
  /** It finished its turn by asking the person something; the rest wait for the answer. */
  | 'asked'
  /** Never run: the person stopped the relay, or carried on past it. */
  | 'skipped';

export interface RelayStep {
  botId: Id;
  /** This agent's part of the request, in a few words. */
  part: string;
  status: RelayStepStatus;
  /** Its run and reply, once it has started. */
  runId: Id | null;
  messageId: Id | null;
  /** Why it did not finish, when it did not. */
  error?: string | null;
  /** The person wants to say yes before this one starts. */
  ask?: boolean;
  /** When the person said that yes. */
  yesAt?: IsoDate | null;
  /**
   * This step looks at the work of the one before it, which another agent did.
   * It passes, or the work goes back with what to fix (dispatch.ts).
   */
  check?: boolean;
  /** How the check ended. Null while it hasn't, or when it never said. */
  verdict?: 'passed' | 'back' | null;
  /** How many times this check sent the work back. */
  sentBack?: number;
  /** On work that came back: what the check said to fix. */
  fix?: string | null;
}

export type RelayState =
  | 'running'
  /** A step did not finish; the rest wait for the person to carry on, retry or stop. */
  | 'held'
  | 'done'
  | 'stopped';

export type RelayHold =
  /** The next step waits for the person's yes. */
  | 'yes'
  /** They paused it. */
  | 'paused'
  /** A check sent the work back as often as it may. A person decides. */
  | 'back'
  /** A check ended without saying whether it passed. */
  | 'unsure'
  /** The next step would start past what the job may spend. */
  | 'cap';

export interface Relay {
  steps: RelayStep[];
  state: RelayState;
  /** `model`: the light model read the request; `order`: the order the agents were named in. */
  plannedBy: 'model' | 'order';
  /** One sentence on why this order, when the model gave one. */
  why?: string | null;
  /** Carried to every step, so a step started later runs as the first one did. */
  startedBy?: string | null;
  effort?: Effort | null;
  /** What the model is told instead of the raw message (a slash command, a create), if anything. */
  ask?: string | null;
  /** Held on purpose: the next step waits for the person's yes, or they paused it. */
  hold?: RelayHold | null;
  /** The team's job this is, when it is one. */
  play?: { id: string; name: string } | null;
  /** Not one more step once this much is spent, in dollars. */
  capUsd?: number | null;
  /** What it has cost so far: every run in its conversation, helpers too. */
  spentUsd?: number;
  /** When it finished or was stopped. */
  endedAt?: IsoDate | null;
}

/* ------------------------------------------------------------------ */
/* Runs, steps, tool calls                                             */
/* ------------------------------------------------------------------ */

export type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'done'
  | 'failed'
  /**
   * Stopped short, and said who it is waiting on.
   *
   * NOT a synonym for "gave up". A run may only be set `blocked` when it has a
   * routable waiting path -- see `classifyStop`. Without one it is `failed`
   * with the reason, because "blocked" that names nobody is a run that ended
   * and a thread that looks finished.
   */
  | 'blocked'
  | 'cancelled';

export interface Run {
  id: Id;
  /** The bot message this run produced. Created up-front, filled in as it goes. */
  messageId: Id;
  threadId: Id;
  botId: Id;
  status: RunStatus;
  /** What the user actually asked for. Kept for routine distillation. */
  prompt: string;
  error: string | null;
  /** Rolled up from steps so the run card does not need a join. */
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** Input written into the vendor's prompt cache. Migration 37; absent before it. */
  tokensCacheWrite?: number;
  costUsd: number;
  startedAt: IsoDate;
  endedAt: IsoDate | null;
  /** Set when this run was started by a routine rather than a human. */
  routineId: Id | null;
  /** Who set this going. See `Initiator`. */
  initiator: Initiator;
  /**
   * The person who started this run, by name, on a server several people use.
   *
   * Null for a run nobody started by hand -- a schedule, a webhook -- and for
   * every run from before this was recorded. A bot a person's run asked for
   * help carries that person's name, because it is still their task. Optional
   * on the wire so a window talking to an older daemon reads it as unknown.
   */
  startedBy?: string | null;
  /**
   * The client this run was for, by name, fixed when it started: the bot's
   * own client, else the workspace's. Null for none, and for every run from
   * before this was recorded. Optional on the wire, like `startedBy`.
   */
  client?: string | null;
  /** The thinking dial for this run (effort.ts). Null for runs from before it existed. */
  effort?: Effort | null;
  /**
   * Reads were real; every acting call was simulated (canvas.ts). Migration 39.
   * Its cost is real -- the model ran -- so it counts toward Spend, budgets and
   * the ledger like any other run.
   */
  dryRun?: boolean;
  /** The workflow run this step run belongs to. Migration 38. */
  workflowRunId?: Id | null;
  /**
   * How it turned out (outcomes.ts `classifyOutcome`). Null while it is going,
   * or while it waits on an answer to a question it asked. Worked out again
   * when feedback about it arrives. Migration 42; absent from older daemons.
   */
  outcome?: RunOutcome | null;
  /**
   * Which model wrote the reply and why: the last model call's route, as the
   * engine reported it (modelRouting.ts `describeRoute`). Null while nothing
   * has answered, and for runs from before it was recorded. Migration 49.
   */
  route?: RouteInfo | null;
}

/**
 * `plan` is a delegated job's plan (jobs.ts): the step a person approves or
 * edits before any work is done.
 */
export type StepKind = 'think' | 'tool' | 'message' | 'error' | 'plan';

/**
 * What a reported saving was measured against.
 *
 * A saving is a subtraction, and a subtraction is only honest if the reader can
 * see what the first operand was. These are the only two first operands the
 * Gateway has, and they are not the same kind of claim:
 *
 *   `named`         the caller asked for a specific model and the router served
 *                   something cheaper. Like for like, and the difference is a
 *                   saving in the ordinary sense of the word.
 *   `plan_ceiling`  the caller sent `auto`, which names no model, so the Gateway
 *                   measured against the priciest model the plan allows. A real
 *                   comparison — and not one anybody asked to be measured
 *                   against, so it may not be presented as money saved.
 *
 * Null means the receipt did not say. That is treated as the unnamed case
 * everywhere: the flattering reading is the one we must not default to.
 */
export type BaselineReason = 'named' | 'plan_ceiling';

export interface Step {
  id: Id;
  runId: Id;
  ordinal: number;
  kind: StepKind;
  /** Short human-readable line for the step drawer. */
  summary: string;
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** Input written into the vendor's prompt cache. Migration 37; absent before it. */
  tokensCacheWrite?: number;
  costUsd: number;
  /**
   * How `costUsd` is known, for a model call: `metered` is the Lobstack
   * Gateway's own figure, `estimated` is arithmetic on published rates, and
   * `unpriced` means nobody could put a price on it. Null on steps that are
   * not model calls and on every step from before this was recorded, which
   * are read as estimated: a figure may only be called metered when the
   * Gateway said so.
   */
  costBasis?: CostBasis | null;
  /**
   * What the engine says this call would have cost otherwise, and against what.
   *
   * Null throughout for an engine that does not report a baseline — Copilot
   * bills a subscription and has nothing to compare against, and an older
   * Gateway predates the field. Never render `savingsUsd` without
   * `baselineReason`: `describeSaving` is the one place that decides the word.
   */
  savingsUsd: number | null;
  baselineModel: string | null;
  baselineReason: BaselineReason | null;
  baselineCostUsd: number | null;
  latencyMs: number;
  createdAt: IsoDate;
  /**
   * For a `think` step, everything the model said while reasoning, as the
   * engine streamed it (capped at 64 KB). On this computer only. Null when
   * the engine shows no reasoning, and on steps from before it was kept.
   */
  reasoning?: string | null;
  /**
   * A picture of the bot's browser just after this step acted on it (E8.1):
   * the content hash of a JPEG in the workspace's file store. Migration 36.
   */
  screenshotSha?: string | null;
}

export interface ToolCall {
  id: Id;
  stepId: Id;
  runId: Id;
  /** MCP server name, or 'builtin' for the runtime's own tools. */
  server: string;
  tool: string;
  argsJson: string;
  resultJson: string | null;
  isReadOnly: boolean;
  ok: boolean | null;
  /**
   * Text in the result that resembles an instruction override, from
   * `scanForInjection`. A signal for the person reading the run -- it does not
   * block anything. Null when nothing matched or the call has not finished.
   */
  injection: Array<{ rule: string; excerpt: string }> | null;
  createdAt: IsoDate;
  /**
   * A dry run's acting call: not made, its result says what it would have done
   * (server/src/dryRun.ts). Migration 39.
   */
  simulated?: boolean;
  /**
   * Whether the result came from outside this app (a web page, an email, a
   * file, any connector): `external`. Set at capture by core/src/review.ts
   * `toolTrust`. A review never learns from external content alone.
   * Migration 43; absent from older daemons.
   */
  trust?: 'internal' | 'external';
  /**
   * What checking the arguments took (core runtime.ts `ArgCheck`): repaired,
   * invalid (and so never run), or a retry that then passed. Absent when they
   * were right first time, and on every call from before migration 56.
   */
  argCheck?: ArgCheck;
}

/* ------------------------------------------------------------------ */
/* Approvals                                                           */
/* ------------------------------------------------------------------ */

export type ApprovalState = 'pending' | 'granted' | 'denied' | 'expired';

/**
 * What kind of thing is being asked for. Mirrors the runtime's own
 * discriminator so the UI can render a diff for a write, a command line for a
 * shell call, and an argument table for an MCP tool.
 */
export type ApprovalKind =
  | 'read'
  | 'write'
  | 'shell'
  | 'mcp'
  | 'url'
  /**
   * Putting a file into the thread.
   *
   * Its own kind rather than `custom_tool`, for one reason: the unattended
   * carve-out in `applyApprovalPolicy`. A 6am routine that generates a report
   * and posts it is the main thing this feature is for, and every
   * non-read-only call on an unattended run is auto-denied -- so without a
   * kind of its own the feature does not work where it is most wanted.
   *
   * The carve-out is defensible only because the bytes can only come from
   * inside the bot's own working directory: posting a file into the thread the
   * bot is already posting messages into is the same reach as the message. The
   * containment check in `post_file` is what that rests on.
   */
  | 'artifact'
  /**
   * Setting up, changing or removing a trigger. Persistent configuration: it
   * makes something run later with nobody watching, so it always asks -- even
   * on a bot set to "Never ask" -- and a run with nobody watching cannot do it
   * at all. See `applyApprovalPolicy`.
   */
  | 'trigger'
  /**
   * Writing down something about the PERSON (their own memory, which every bot
   * in every workspace reads) or forgetting anything. Both outlast the run and
   * reach beyond it, so -- like a trigger -- they always ask, and a run with
   * nobody watching cannot do them.
   */
  | 'memory'
  /**
   * Using the person's computer: the screen, the mouse, the keyboard, an app
   * (E8.2, computer.ts). Always asks, even on "Never ask"; never unattended;
   * "for this session" is one app for ten minutes.
   */
  | 'computer'
  /**
   * Paying: an on-chain transfer or an x402 payment from the bot's own wallet
   * (docs/specs/agent-payments.md). Judged by the bot's spending rules in
   * `Orchestrator.policyFor`, never by "Never ask"; never remembered; never
   * approvable from the phone.
   */
  | 'payment'
  /**
   * Changing how the workspace is set up: what a table is (its name, a
   * column's name or choices, removing a column, deleting the table), a
   * routine (its instruction, schedule or on/off state, deleting it) or a skill
   * (writing one, attaching or detaching it, deleting it). It outlasts the run
   * and changes what later runs do, so -- like a trigger -- it always asks,
   * "always allow" is never offered, and a run with nobody watching cannot do
   * it. See `applyApprovalPolicy`.
   */
  | 'setup'
  /**
   * Signing in to a website with a login saved in the vault (logins.ts). The
   * first time each agent uses each login it asks, even on "Never ask";
   * "Always for this agent" is kept for that agent and login. A run with
   * nobody watching may use only a login marked "Allow in scheduled runs".
   * An approval rule may make it ask or refuse it, never let it through.
   */
  | 'login'
  /**
   * Reading a file or looking in a folder on the person's computer outside
   * the folders attached to the agent (localFiles.ts). Asks, whatever the
   * agent is set to; the only standing yes is "Allow this folder for this
   * agent", kept until Settings › Permissions takes it back. A run with
   * nobody watching reads only where that was said. A credential store or
   * the app's own data is never read; a `.env` file asks every time.
   */
  | 'files'
  | 'custom_tool'
  | 'other';

export interface Approval {
  id: Id;
  runId: Id;
  threadId: Id;
  botId: Id;
  /** The runtime's request id. Opaque; used to resolve the suspended call. */
  requestId: string;
  kind: ApprovalKind;
  /** One line: "Send an email to 3 recipients". */
  intention: string;
  /** The tool or command being asked for. */
  target: string;
  /** Pretty-printed detail: a unified diff, a command, an argument table. */
  detail: string;
  /**
   * The same detail as structured JSON, so the client renders an argument
   * table without re-parsing a string the daemon just stringified.
   * Shape depends on `kind`; null when there is nothing structured to say.
   */
  detailJson: string | null;
  state: ApprovalState;
  /**
   * Who set the run going that asked for this. Copied from the run rather than
   * joined: an audit row whose most important question needs a join is one that
   * gets answered wrong, and a run can be deleted while its trail should not be.
   */
  initiator: Initiator;
  /**
   * Whether a person decided this, or the policy did.
   *
   * Null while pending. Every decision is now recorded — including the ones the
   * policy made without anybody seeing them, which used to leave no row at all:
   * an auto-denied call wrote an error step and an auto-approved one wrote
   * nothing, so the calls made with nobody watching were the only calls with no
   * trail. That is exactly backwards.
   */
  decidedBy: 'person' | 'policy' | null;
  /**
   * An extra answer given with a yes, for cards that offer one. Today only a
   * trigger card: `turn_on` when the person chose "Approve and turn it on".
   * Null everywhere else and on every row before v28.
   */
  choice?: 'turn_on' | null;
  /**
   * The run's `startedBy`, copied onto the card for the same reason
   * `initiator` is: who may approve it must not depend on a join.
   */
  startedBy?: string | null;
  /**
   * Which person pressed the button, on a server several people use. Null when
   * the policy decided, while pending, and on a single-user install from before
   * this was recorded.
   */
  decidedByName?: string | null;
  /**
   * Where the answer came from when it was not this window: `phone` for a
   * phone paired for approvals, `telegram` for a press of a button in the
   * Telegram chat paired for them. Null for the desktop and the policy.
   */
  decidedVia?: 'phone' | 'telegram' | null;
  /** The phone's name, for "Approved from iPhone · Safari", or "Telegram". */
  decidedViaLabel?: string | null;
  /**
   * When granted with "always allow this", the rule we stored so the same
   * shape of call auto-approves next time.
   */
  rememberRule: string | null;
  /**
   * Whether a yes does something that cannot be taken back: a message sent, a
   * payment, a delete. Decided by the daemon when the request is made, from
   * the tool's own declaration (`irreversibleFor`), so the card's "This can't
   * be undone." is never a guess. Absent from a daemon before 0.11.25 and null
   * on rows written before v55; the window then falls back to the tool's name.
   */
  irreversible?: boolean | null;
  decidedAt: IsoDate | null;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Connectors                                                          */
/* ------------------------------------------------------------------ */

export type ConnectorTransport = 'stdio' | 'http';
export type ConnectorStatus = 'unconfigured' | 'ready' | 'error';

/**
 * What a connector check found, kept apart on purpose.
 *
 * - `reachable`: the service answered and, where it has credentials, accepted
 *   them.
 * - `auth_failed`: the service answered and refused the credentials.
 * - `unreachable`: nothing answered -- network, timeout, or a server process
 *   that would not start.
 * - `misconfigured`: the stored configuration was refused before anything was
 *   contacted.
 *
 * Collapsing these into pass/fail is how a wrong token and a dead host end up
 * with the same red dot and the same useless advice.
 */
export type ConnectorCheckOutcome = 'reachable' | 'auth_failed' | 'unreachable' | 'misconfigured';

/**
 * A connector check's message, with the raw facts behind it.
 *
 * A start that failed has two readers: the person, who needs one sentence
 * ("Lobstack couldn't download this connector..."), and whoever debugs it, who
 * needs the exit code and the last lines the server printed. Both travel in
 * `statusMessage`, the sentence first and the facts after this mark, so a row
 * needs no new column and an older window simply shows all of it.
 */
export const CHECK_DETAIL_MARK = '\n\nDetails:\n';

export function joinCheckMessage(summary: string, detail: string): string {
  return detail.trim() ? `${summary}${CHECK_DETAIL_MARK}${detail.trim()}` : summary;
}

export function splitCheckMessage(message: string): { summary: string; detail: string } {
  const at = message.indexOf(CHECK_DETAIL_MARK);
  if (at < 0) return { summary: message, detail: '' };
  return { summary: message.slice(0, at), detail: message.slice(at + CHECK_DETAIL_MARK.length) };
}

export interface Connector {
  id: Id;
  workspaceId: Id;
  /** Registry key: 'github', 'gmail', 'filesystem', 'postgres', ... */
  kind: string;
  label: string;
  transport: ConnectorTransport;
  /** Command + args for stdio, or url + headers for http. No secrets here. */
  configJson: string;
  /**
   * Pointer into the OS keychain / vault. Never the secret itself, so a synced
   * database is not a breach.
   */
  credentialRef: string | null;
  status: ConnectorStatus;
  statusMessage: string | null;
  /** The last check's verdict. Null until somebody has checked it. */
  checkOutcome: ConnectorCheckOutcome | null;
  /** When that check ran, so a stale green is not read as a current one. */
  checkedAt: IsoDate | null;
  /**
   * Who last connected this -- added it or signed it in -- on a server several
   * people use. A connector acts as whoever signed it in, so on a shared server
   * this is the answer to "whose account is this". Null when nobody is
   * recorded, which the window says rather than guessing.
   */
  addedBy?: string | null;
  createdAt: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Routines                                                            */
/* ------------------------------------------------------------------ */

export interface Routine {
  id: Id;
  botId: Id;
  name: string;
  /** The distilled, parameterised instruction. Editable by the user. */
  instructionMd: string;
  /** Restrict the routine to the tools the source run actually used. */
  toolAllowlist: string[];
  /** The thread this was learned from, for provenance. */
  sourceThreadId: Id | null;
  /** 5-field cron, evaluated in `timezone`. Null = manual trigger only. */
  scheduleCron: string | null;
  /**
   * The IANA time zone the schedule is read in ("America/Chicago"), so 9am
   * means the person's 9am on both sides of a clock change and on a daemon
   * whose own clock is set to somewhere else. Null on rows from before v28,
   * which are read in the daemon's own zone, as they always were.
   */
  timezone?: string | null;
  /**
   * The channel each run's thread goes in. Null is the bot's direct messages,
   * which is where every routine posted before v28.
   */
  postChannelId?: Id | null;
  enabled: boolean;
  lastRunAt: IsoDate | null;
  nextRunAt: IsoDate | null;
  createdAt: IsoDate;
  /** What to do about runs missed while the computer slept (canvas.ts). Migration 38; absent reads as 'ask'. */
  catchUp?: CatchUpPolicy;
  /**
   * The workflow's steps (canvas.ts). Null or empty is a one-step routine:
   * `instructionMd` is the whole of it, as before migration 38.
   */
  steps?: WorkflowStep[] | null;
}

/**
 * Scheduled times a routine did not run because the app was not running.
 *
 * Recorded, never acted on: the scheduler does not catch up on its own,
 * because a burst of unattended runs on launch is exactly what the approval
 * model is built to prevent. A person sees these and decides -- run it now,
 * through the normal attended path, or dismiss.
 *
 * One open record per routine; a second detection before it is resolved
 * widens this one rather than adding another.
 */
export interface RoutineMiss {
  id: Id;
  routineId: Id;
  /** How many scheduled times were missed. Capped; see MISSED_COUNT_CAP. */
  occurrences: number;
  /** The first and last scheduled time missed. */
  firstAt: IsoDate;
  lastAt: IsoDate;
  detectedAt: IsoDate;
  resolvedAt: IsoDate | null;
  resolution: 'dismissed' | 'caught_up' | null;
}

/** Counting stops here: a `* * * * *` routine closed for a month is 43,200. */
export const MISSED_COUNT_CAP = 10_000;

/* ------------------------------------------------------------------ */
/* Triggers                                                            */
/* ------------------------------------------------------------------ */

/**
 * Something outside the workspace waking a bot. M3.1-M3.4.
 *
 * Until this existed, a bot moved only when a person messaged it, another bot
 * asked it, or cron fired. `tasks/todo.md` carried the line for weeks: "Nothing
 * can deliver an event. A bot cannot react to a failing CI run, a new issue, or
 * a pushed commit."
 *
 * THE RULE THIS IS BUILT AROUND, and every field below follows from it:
 *
 *     THE INGRESS HANDS THE BOT AN ADDRESS, NEVER CONTENT.
 *
 * A webhook body is written by strangers. `issue.title` and `issue.body` are
 * prose from whoever opened the issue, so they do NOT come through: the trigger
 * passes the issue's number and URL, and the bot fetches the issue itself
 * through its github connector -- where the text arrives labelled
 * `trust="untrusted"`, is scanned for injection, needs an approval, and lands in
 * the step trace. Attacker prose can only reach a model down a path that already
 * labels and records it, which is a structural version of the rule rather than a
 * filter somebody has to remember to apply.
 *
 * WHAT IS DELIBERATELY ABSENT, each because its presence would undo that:
 *
 *   - For a GitHub trigger, no interpolation of event values into
 *     `instructionMd`. The moment a payload value can be placed anywhere in the
 *     instruction, the instruction's shape is partly attacker-chosen.
 *
 *     Other sources (v28) do fill a template -- `{{body}}`, `{{json.path}}` --
 *     because for a form post or a Stripe event the content IS the job. Every
 *     value filled in arrives inside its own `<event_facts trust="untrusted">`
 *     block, the same wrapper connector output gets, so it can be read and not
 *     obeyed; the rest of the instruction is the person's words, unchanged.
 *   - No `unattended` flag. An event run is unattended, always. A switch to run
 *     one attended would be a button that turns the safeguard off, and the
 *     safeguard is what makes the rest of this defensible.
 *   - No URL. It is derived from the daemon's config and this id, so it cannot
 *     drift from the route that actually serves it.
 *   - No secret. It lives in the vault under `trigger:<id>`, so `trigger.list`
 *     and `system.bootstrap` structurally cannot carry one.
 */

/** Which catalogue entry decides what counts as a match. See `triggers.ts`. */
export type GithubTriggerKind = 'ci_failed' | 'issue_assigned' | 'review_requested';
/**
 * `custom` is every trigger that is not one of the three GitHub catalogue
 * entries: its source, filter and prompt template say what it does.
 */
export type TriggerKind = GithubTriggerKind | 'custom';

/**
 * Where an event comes from.
 *
 *   github    -- a GitHub webhook, matched by the fixed catalogue (triggers.ts)
 *   webhook   -- anything that can POST: through the trigger inbox on lobstack.ai
 *   folder    -- a file added or changed in a folder on this computer
 *   table     -- a row added or changed in one of this workspace's tables
 *   app       -- something in this app: a run failed, an approval waited, spend
 *   connector -- a read-only connector tool, asked on an interval, whose answer changed
 *   web       -- a web page, fetched on an interval, whose text changed
 *
 * A schedule is a routine, and lives in `Routine`.
 */
export type TriggerSource = 'github' | 'webhook' | 'folder' | 'table' | 'app' | 'connector' | 'web';

export const TRIGGER_SOURCES: readonly TriggerSource[] = [
  'github',
  'webhook',
  'folder',
  'table',
  'app',
  'connector',
  'web',
];

/**
 * Why a delivery did not start a run.
 *
 * Shown to the person, never to the sender: the HTTP response goes into a third
 * party's delivery log, readable by every admin of that repository.
 */
export type TriggerRefusal =
  | 'signature'
  | 'malformed'
  | 'unmatched'
  | 'duplicate'
  | 'rate'
  | 'daily'
  | 'paused'
  | 'disabled'
  /** The filter said no. */
  | 'filtered'
  /** A check could not be made: the page did not load, the connector refused. */
  | 'error'
  /** The first look at a page or a connector: remembered, nothing to compare with yet. */
  | 'baseline';

export const TRIGGER_REFUSALS: readonly TriggerRefusal[] = [
  'signature',
  'malformed',
  'unmatched',
  'duplicate',
  'rate',
  'daily',
  'paused',
  'disabled',
  'filtered',
  'error',
  'baseline',
];

/** One condition an event must meet. `field` uses the template's names. */
export interface TriggerCondition {
  field: string;
  op: 'equals' | 'not_equals' | 'contains' | 'not_contains' | 'exists' | 'matches' | 'gt' | 'lt';
  value?: string;
}

export interface TriggerFilter {
  /** `all` (every condition) or `any` (at least one). Empty conditions pass. */
  match: 'all' | 'any';
  conditions: TriggerCondition[];
}

export interface Trigger {
  id: Id;
  botId: Id;
  /** What a person calls it. */
  name: string;
  kind: TriggerKind;
  source: TriggerSource;
  /**
   * The instruction, FIXED. A payload never becomes this and never edits it.
   * Same role as `Routine.instructionMd`, and editable by the user for the same
   * reason: a memory nobody can correct is not one.
   */
  instructionMd: string;
  /**
   * Same semantics as `Routine.toolAllowlist`, and never widened by an event.
   *
   * Empty is the honest default and it is restrictive: an event run is
   * unattended, so `applyApprovalPolicy` auto-denies every non-read-only call
   * and denies `shell` outright. A trigger saved from a thread inherits what
   * that thread's calls actually succeeded at, which is the only way to earn
   * more.
   */
  toolAllowlist: string[];
  /** Provenance, when it was distilled from a thread. */
  sourceThreadId: Id | null;
  /** `owner/name` the event must be on, or null for any. */
  repoFilter: string | null;
  /**
   * The GitHub login this trigger is about -- the assignee, the requested
   * reviewer.
   *
   * A bot has no identity on GitHub, so this is configured and never derived.
   * `issue_assigned` and `review_requested` cannot be created without it: a
   * trigger that cannot tell whose issue it is fires on everybody's.
   */
  actorLogin: string | null;
  /** Vault key holding the signing secret. Mirrors `Repo.credentialKey`. */
  secretRef: string;
  enabled: boolean;
  lastEventAt: IsoDate | null;
  lastRunAt: IsoDate | null;
  lastRefusalAt: IsoDate | null;
  lastRefusal: TriggerRefusal | null;
  /**
   * The daily ceiling's counter, in the DATABASE rather than in memory.
   *
   * The same split `dispatch.ts` argues for: a minute window lives in memory
   * because a restart is also a minute of silence, but a day outlives any
   * restart, and an in-memory daily counter is a ceiling a crash loop removes.
   */
  runsToday: number;
  /** `YYYY-MM-DD`, UTC. The day `runsToday` counts. */
  runsTodayDate: string | null;
  createdAt: IsoDate;

  /* ---- v28: one framework for every source ---- */

  /**
   * The source's own settings, validated by `normaliseTriggerConfig`. `{}` for
   * a GitHub trigger, whose settings are the two columns above.
   */
  config: Record<string, unknown>;
  /** Conditions an event must meet before it starts anything. */
  filter: TriggerFilter;
  /** The channel each run's thread goes in. Null is the bot's direct messages. */
  postChannelId: Id | null;
  /** Runs per minute this trigger may start, at most `TRIGGER_CAPS.perMinute`. */
  maxPerMinute: number;
  /** Runs per day, at most `TRIGGER_CAPS.perDay`. */
  maxPerDay: number;
  /** Who made it. A bot's trigger starts off until a person turns it on. */
  createdBy: 'person' | 'bot';
  /** The trigger inbox on lobstack.ai a webhook arrives through. No token here. */
  inboxId: Id | null;
  /** When a polling source (connector, web page) last looked, and next will. */
  lastCheckAt: IsoDate | null;
  nextCheckAt: IsoDate | null;
}

/**
 * One delivery, recorded.
 *
 * Exists so a webhook is not unauditable magic -- "every action is
 * attributable, approvable and priced" has to hold for the ones nobody started
 * -- and so a GitHub retry is structurally a no-op rather than a second run.
 */
export interface TriggerEvent {
  id: Id;
  triggerId: Id;
  /**
   * `X-GitHub-Delivery`. UNIQUE with `triggerId`, and that index IS the de-dup:
   * GitHub retries, and without it a retry is a second run against one event.
   */
  deliveryId: string;
  /** `X-GitHub-Event`, as delivered. Length-capped and character-restricted. */
  eventName: string;
  outcome: 'ran' | TriggerRefusal;
  runId: Id | null;
  threadId: Id | null;
  /** Which injection rules the EXTRACTED values tripped, if any. */
  injectionJson: string | null;
  receivedAt: IsoDate;
  /** One line about what arrived, in plain words. Null before v28. */
  summary?: string | null;
  /** Why, when it did not run and the reason needs more than the outcome. */
  detail?: string | null;
  /** Fired by the Test button with a sample event. */
  test?: boolean;
}

/* ------------------------------------------------------------------ */
/* Artifacts                                                           */
/* ------------------------------------------------------------------ */

/**
 * `app` is a small interactive page a bot built (post_app): HTML, CSS and JS
 * that run sandboxed in the canvas, talking to it only by postMessage.
 */
export type ArtifactKind = 'file' | 'link' | 'diff' | 'table' | 'app';

export interface Artifact {
  id: Id;
  runId: Id;
  /**
   * The message this renders under, when there is one.
   *
   * Null for a run-scoped artifact and for every row written before V14.
   * `runId` answers "what did this run produce"; this answers "which bubble
   * does it belong to". Both are worth asking and they are not the same
   * question.
   */
  messageId: Id | null;
  kind: ArtifactKind;
  title: string;
  /** File path, URL, or inline payload depending on kind. */
  uri: string;
  /** What it is called in the thread, and what a download is named. */
  name: string;
  /** The real media type. Never echoed by the HTTP route -- see httpServer. */
  mediaType: string;
  bytes: number;
  /** Content address. Also the filename in the blob store. */
  sha256: string;
  metaJson: string;
  createdAt: IsoDate;
  /**
   * The version series this belongs to: the id of its first version. Every
   * new version of a document -- a bot posting the same name again, a person
   * editing it, a revision asked for on a selection -- joins its series.
   * Migration 33; absent on the wire from an older daemon.
   */
  seriesId?: Id | null;
  /** 1 for the first version of its series. */
  version?: number;
  /** Who wrote this version. */
  author?: 'bot' | 'person';
}

/* ------------------------------------------------------------------ */
/* Attachments                                                         */
/* ------------------------------------------------------------------ */

/**
 * How an attachment reaches the model, which is the only distinction that
 * changes behaviour.
 *
 * `text` is read and folded into the prompt, so it works on every engine
 * including the ones with no multimodal support at all. `image` is handed to
 * the adapter as a content block, so it works only where the engine takes one —
 * and where it does not, the person is told before the run rather than after.
 *
 * There is deliberately no `binary`. A PDF or a .docx that reaches a model as
 * base64 is tokens spent on a container format, and one that reaches it as
 * nothing at all is worse: the bot answers as if the file were empty and
 * nobody can tell. Refusing with a sentence is the honest third option.
 */
export type AttachmentKind = 'image' | 'text';

export interface Attachment {
  id: Id;
  /** Attachments belong to the message they were sent with. */
  messageId: Id;
  kind: AttachmentKind;
  /** What the person called it. Shown, never used as a path. */
  name: string;
  mediaType: string;
  bytes: number;
  /**
   * Content hash, and the file's name on disk.
   *
   * Content-addressed for two reasons. The same screenshot pasted into four
   * threads is stored once. And a filename derived from content cannot be
   * steered by a person naming a file `../../harness.db`, because the name
   * never reaches the filesystem.
   */
  sha256: string;
  createdAt: IsoDate;
}

/**
 * The most one message may carry.
 *
 * Small on purpose. Every one of these is either bytes on the wire to a model
 * that charges by the token, or text spent from a context window — so the cap
 * is about somebody's bill, not about disk.
 */
export const MAX_ATTACHMENTS_PER_MESSAGE = 4;

/* ------------------------------------------------------------------ */
/* Artifact caps                                                       */
/* ------------------------------------------------------------------ */

/*
 * These are DISK caps, and the attachment caps above are TOKEN caps. That is
 * why none of the numbers are shared and none are reused: an artifact never
 * becomes tokens -- nothing in the prompt path reads that table -- so the
 * reasoning that makes 5MB right for an image a model must read says nothing
 * about a video a person will download.
 */

/** Per artifact. An mp4 is the intended case, not the edge one. */
export const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;

/**
 * Per run. The brake on a bot that has decided posting files is the task.
 *
 * It matters more than usual here because an unattended run can post without
 * asking anybody, so this is the control standing in for the human who is not
 * there.
 */
export const MAX_ARTIFACTS_PER_RUN = 10;

/**
 * Per document sent for text extraction.
 *
 * Larger than MAX_TEXT_BYTES because this is the ORIGINAL -- the thing that
 * gets parsed and stored for download. What comes out of it is still capped at
 * MAX_TEXT_BYTES, because that part does land in a prompt.
 */
export const MAX_DOC_BYTES = 25 * 1024 * 1024;

/** Per image. Roughly a phone screenshot; well past a diagram or a chart. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * Per text file, matching `MAX_SKILL_CHARS` in the daemon.
 *
 * The same reasoning applies for the same reason: this lands in a prompt, and
 * 64,000 characters is already a large fraction of a context window before the
 * person has said anything.
 */
export const MAX_TEXT_BYTES = 64_000;

/**
 * What counts as text, by media type.
 *
 * Extension-led detection was the other option and it is worse: a file called
 * `notes.txt` that is actually a zip would be inlined as mojibake, and a code
 * file with no extension would be refused. The browser fills the media type in
 * from its own sniffing, and where it gives up (`application/octet-stream`) the
 * honest answer is to refuse rather than to guess.
 */
export function attachmentKindFor(mediaType: string): AttachmentKind | null {
  const type = mediaType.split(';')[0]!.trim().toLowerCase();
  if (type.startsWith('image/')) {
    // SVG is an image that is also a document: it can carry script, and it is
    // rendered by the same engine that renders the app. No engine needs it.
    return type === 'image/svg+xml' ? null : 'image';
  }
  if (type.startsWith('text/')) return 'text';
  // The application/* types that are text wearing a different label. Listed
  // rather than pattern-matched on `+json`/`+xml`, because the list is short
  // and a pattern would quietly admit the next thing that happens to match.
  return TEXTUAL_APPLICATION_TYPES.has(type) ? 'text' : null;
}

const TEXTUAL_APPLICATION_TYPES = new Set([
  'application/json',
  'application/x-ndjson',
  'application/xml',
  'application/yaml',
  'application/x-yaml',
  'application/toml',
  'application/sql',
  'application/javascript',
  'application/typescript',
  'application/x-sh',
  'application/x-httpd-php',
  'application/csv',
]);

/* ------------------------------------------------------------------ */
/* Derived views                                                       */
/* ------------------------------------------------------------------ */

/** What the bot rail renders. Cheap to compute, refreshed on every event. */
export interface BotPresence {
  botId: Id;
  state: PresenceState;
  /** Pending approvals across all this bot's threads. */
  pendingApprovals: number;
  /** Currently running runs. */
  activeRuns: number;
  /** Month-to-date spend in USD: what the agent's work cost. */
  spendMtdUsd: number;
  /**
   * Month-to-date money the agent paid, in USD: payments from its wallet that
   * went out, and saved cards or bank accounts a person said yes to filling
   * (core spendLimit.ts). Counts against its limit with `spendMtdUsd`.
   * Absent from an older daemon: nothing paid is known.
   */
  paidMtdUsd?: number;
  /** True when spendMtdUsd plus paidMtdUsd has crossed the bot's budget and it is paused. */
  budgetPaused: boolean;
}

/** Why a model request was made. A turn is a bot working; the rest are the app's own side jobs. */
/**
 * `review`: a bot looking back at its work and writing episodes (bots that learn, step 2).
 * `replay`: testing a change by re-running past jobs in Dry Run (step 3).
 */
export type ModelCallSource = 'turn' | 'router' | 'taste' | 'review' | 'replay' | 'writing';

export interface SpendSummary {
  workspaceId: Id;
  /** First instant of this month on this computer's clock. Label it in local time. */
  monthStart: IsoDate;
  totalUsd: number;
  /**
   * Per bot. `usd` is its runs plus its side calls; `requests` is every model
   * request made for it, the number a vendor's dashboard counts.
   */
  byBot: Array<{ botId: Id; botName: string; usd: number; runs: number; requests: number; sideUsd: number }>;
  /** Per model, every kind of token the vendor bills, each counted once. */
  byModel: Array<{
    model: string;
    usd: number;
    requests: number;
    tokensIn: number;
    tokensOut: number;
    tokensCached: number;
    tokensCacheWrite: number;
  }>;
  /**
   * Per model the person chose, which with Astacor isn't the one that
   * answered: `by` says which did, the most used first.
   */
  chosen: Array<{ model: string; usd: number; requests: number; by: string[] }>;
  /** What models cost each day, the first of the month to today by this computer's clock. A zero for a quiet day. */
  days: Array<{ day: string; usd: number }>;
  /** Every model request this month, from the request ledger. */
  requests: number;
  /** How the month's figures are known, as request counts. Only an all-metered month is a bill. */
  basis: Record<CostBasis, number>;
  /** Requests that stopped part-way and were still counted, because the vendor bills them. */
  incompleteRequests: number;
  /** The app's own model calls -- routing messages, learning taste -- by kind. */
  bySource: Array<{ source: ModelCallSource; usd: number; requests: number }>;
  /**
   * Month-to-date savings, grouped by what each was measured against.
   *
   * Deliberately not one number. A single "saved $12.40" would fold like-for-
   * like routing in with comparisons against a plan ceiling nobody asked for,
   * and the view has no way to take that apart again.
   */
  savings: Array<{
    baselineReason: BaselineReason | null;
    baselineModel: string | null;
    savingsUsd: number;
  }>;
}
