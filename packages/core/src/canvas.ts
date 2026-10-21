/**
 * The canvas update: the shapes the canvas reads for designs, browser
 * activity, automations and workflows. The methods and events that carry them
 * are in protocol.ts; this file is the vocabulary.
 *
 * The proposal is the project doc "Canvas: what to build for Automations,
 * Design, Browser and Workflows" (2026-10-02). Decisions taken there: workflows
 * are ordered steps, not a node graph; a dry run does real reads and simulated
 * writes.
 */

import type { ApprovalPolicy, Id, IsoDate, RunStatus } from './domain.js';

/* ------------------------------------------------------------------ */
/* Design                                                              */
/* ------------------------------------------------------------------ */

/**
 * What a design was made at, read back from its own `.html` (post_design
 * writes `--w`, `--h` and the palette into `:root`). Null from
 * `artifact.design` for a file that is not a design.
 */
export interface DesignInfo {
  /** CSS pixels. */
  width: number;
  height: number;
  /** `story`, `square`, `a4`, `slide`, `og`, ... or null for a custom size. */
  preset: string | null;
  /** How many pages the design has (a deck or a multi-page document). */
  pages: number;
  /** The palette's CSS variables, in the order the design declares them: `--bg` -> `#fff`. */
  palette: Array<{ name: string; value: string }>;
  /** The named palette it started from, when one was used. */
  paletteName: string | null;
  /** The fonts the design asks for, first family of each stack. */
  fonts: string[];
  /**
   * The other options made with this one ("show me three"). Empty for a
   * design made on its own. Every option is a version in one series; the one
   * picked becomes the newest.
   */
  options: DesignOption[];
}

export interface DesignOption {
  artifactId: Id;
  /** The bot's short name for the option: "Bold", "Quiet", "Photo-led". */
  label: string;
  version: number;
  sha256: string;
  /** The PNG rendered for it, for the grid. Null while it renders or when it failed. */
  previewSha256: string | null;
}

/* ------------------------------------------------------------------ */
/* Browser                                                             */
/* ------------------------------------------------------------------ */

export type KeyModifier = 'Alt' | 'Control' | 'Meta' | 'Shift';

/** A point on the page, in the page's CSS pixels (the frame's `w` x `h`). */
export interface PagePoint {
  x: number;
  y: number;
}

/** A rectangle on the page, in the page's CSS pixels. */
export interface PageBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * What a bot just did in its browser, for the live view to draw: a ripple at
 * the point, an outline round the element, a line in the step strip.
 * Sent as `browser.action` while someone watches.
 */
export interface BrowserAction {
  /** The browser tool: `browser_click`, `browser_type`, `browser_navigate`, ... */
  tool: string;
  /** One line a person reads: `Clicked "Sign in"`, `Typed into Search`, `Opened example.com`. */
  label: string;
  /** The element acted on, when there was one and it was on screen. */
  box: PageBox | null;
  url: string;
  at: IsoDate;
}

/**
 * A bot asking the person to drive (B2): a login wall, a CAPTCHA, a payment.
 * The canvas opens on the browser with the reason; the bot's run waits until
 * the person takes over and hands back, or the request lapses.
 */
export interface BrowserHelpRequest {
  botId: Id;
  runId: Id;
  threadId: Id;
  reason: string;
  at: IsoDate;
  /** When the bot stops waiting. */
  expiresAt: IsoDate;
  /**
   * `human_check`: a site in the bot's browser asked it to prove it is a
   * person, and the tool call that met it is waiting. Shown with Continue
   * (the person passed it) and Skip. Absent: a `request_help` ask.
   */
  kind?: 'help' | 'human_check';
  /** The page that asked, for a human check. */
  url?: string;
  host?: string;
}

/**
 * A human check an unattended run met and did not wait for (nobody was
 * watching). Kept in Needs You so the person can pass it once, in the bot's
 * own browser, before the next run. In memory only: gone with the daemon.
 */
export interface HumanCheckNote {
  id: Id;
  botId: Id;
  runId: Id | null;
  host: string;
  url: string;
  at: IsoDate;
}

/* ------------------------------------------------------------------ */
/* Automations                                                         */
/* ------------------------------------------------------------------ */

/**
 * What a routine does about runs its computer was asleep for (A4).
 *  - ask:  today's behaviour; the missed run waits for a click.
 *  - once: run once on waking, however many were missed.
 *  - all:  run each missed occurrence, up to a cap.
 *  - skip: note it and wait for the next one.
 */
export type CatchUpPolicy = 'ask' | 'once' | 'all' | 'skip';

/** One run of a routine or a trigger, for its history (A2). */
export interface AutomationRun {
  runId: Id | null;
  threadId: Id | null;
  /** Null for a trigger event that was refused before any run started. */
  status: RunStatus | null;
  /** For a trigger: `ran`, or why it was refused (`filtered`, `rate_limited`, ...). */
  outcome: string | null;
  startedAt: IsoDate;
  endedAt: IsoDate | null;
  costUsd: number;
  /** The first line of what the run posted, or the refusal in words. */
  summary: string | null;
  dryRun: boolean;
  /** The workflow run this belongs to, for a routine with steps. */
  workflowRunId: Id | null;
  test: boolean;
}

/* ------------------------------------------------------------------ */
/* Workflows                                                           */
/* ------------------------------------------------------------------ */

/**
 * One step of a workflow (W1). A routine with steps is a workflow; a routine
 * without them is one step, its own instruction, as it always was.
 *
 * The bot is the executor: a step is prose plus its controls. "Only if" and
 * "for each" are prose too, read by the step's bot at the start of its run.
 */
export interface WorkflowStep {
  /** Stable within the workflow, so a run's state and a resume point survive edits. */
  id: string;
  title: string;
  instructionMd: string;
  /** A different bot for this step; null is the workflow's own bot. */
  botId: Id | null;
  /** Narrows the tools for this step; null keeps the bot's. */
  toolAllowlist: string[] | null;
  /** Null keeps the bot's own approval policy. */
  approval: ApprovalPolicy | null;
  /** The step runs only when this holds, judged by its bot from what came before. */
  onlyIf: string | null;
  /** Run the step once per item: "each row of Leads where Status is New", "each file in /inbox". */
  forEach: string | null;
}

export const MAX_WORKFLOW_STEPS = 20;

export type WorkflowStepStatus = 'waiting' | 'running' | 'done' | 'skipped' | 'failed' | 'cancelled';

export interface WorkflowStepState {
  stepId: string;
  status: WorkflowStepStatus;
  runId: Id | null;
  /** The step's result in a line, or why it was skipped or failed. */
  summary: string | null;
  costUsd: number;
  startedAt: IsoDate | null;
  endedAt: IsoDate | null;
  /** Approvals this step is waiting on right now. */
  pendingApprovals: number;
}

export type WorkflowRunStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface WorkflowRun {
  id: Id;
  routineId: Id;
  threadId: Id;
  status: WorkflowRunStatus;
  dryRun: boolean;
  /** The steps as they were when the run started, so later edits do not rewrite history. */
  steps: WorkflowStep[];
  state: WorkflowStepState[];
  startedAt: IsoDate;
  endedAt: IsoDate | null;
}
