/**
 * Improvements (bots that learn, step 2): every change a bot would make to how
 * it behaves, as a proposal with evidence that a person keeps, edits or
 * rejects. Nothing here changes anything; the daemon applies a kept one
 * through the memory repo (server/src/improvements.ts), so the audit trail is
 * the same one a person's own edit leaves.
 *
 * THE ONE RULE. A bot never changes itself on its own. Episodes are the one
 * exception, and they are not improvements: they record what happened, not how
 * to behave, so they are written directly (memory.ts `episode`).
 *
 * The contract below is shared with step 3 (skill versions and the replay
 * test), which reads `Improvement` only after the two are joined.
 */

import type { MemoryScope } from './memory.js';

export type ImprovementKind = 'memory_add' | 'memory_edit' | 'memory_forget' | 'lesson' | 'taste' | 'skill_edit' | 'autonomy_grant';
export type ImprovementSource = 'detector' | 'review';
export type ImprovementStatus = 'proposed' | 'kept' | 'edited' | 'rejected' | 'expired' | 'undone';
export interface Improvement {
  id: string; botId: string;
  scope: MemoryScope; scopeId: string | null;      // from memory.ts, extended below
  kind: ImprovementKind;
  targetId: string | null;                          // memory item id, skill id for skill_edit, shape key for autonomy_grant
  beforeText: string | null; afterText: string;
  rationale: string; evidence: EvidenceRef[]; confidence: number; // 0..1
  source: ImprovementSource; status: ImprovementStatus;
  createdAt: number; decidedAt: number | null; decidedBy: string | null;
  appliedRef: string | null;                        // memory item id, skill_version id or autonomy_grant id once applied
  replay: ReplaySummary | null;                     // filled by step 3; null until the join
}
export type EvidenceRef = { type: 'message' | 'run' | 'feedback' | 'approval'; id: string };
export interface ReplaySummary { better: number; of: number; costUsd: number; reportId: string }

/**
 * Where a piece of evidence leads in the window: the exact message, run or
 * approval. Worked out by the daemon, which has the rows.
 */
export interface EvidenceLink {
  type: EvidenceRef['type'];
  id: string;
  /** "Your correction", "Run on 10 Oct", ... */
  label: string;
  runId: string | null;
  threadId: string | null;
  messageId: string | null;
}

/* ------------------------------------------------------------------ */
/* Rules around the contract                                           */
/* ------------------------------------------------------------------ */

export const IMPROVEMENT_KINDS: readonly ImprovementKind[] = ['memory_add', 'memory_edit', 'memory_forget', 'lesson', 'taste', 'skill_edit', 'autonomy_grant'];
/** Kinds the app proposes on its own, from records, never from a model's answer (review.ts). */
export const DETECTED_ONLY_KINDS: ReadonlySet<ImprovementKind> = new Set(['taste', 'autonomy_grant']);
export const IMPROVEMENT_STATUSES: readonly ImprovementStatus[] = ['proposed', 'kept', 'edited', 'rejected', 'expired', 'undone'];
export const EVIDENCE_TYPES: readonly EvidenceRef['type'][] = ['message', 'run', 'feedback', 'approval'];

/** A proposal nobody decided on in this many days expires, so the list never rots. */
export const IMPROVEMENT_EXPIRE_DAYS = 14;
/** A kept improvement can be undone for this many days. */
export const IMPROVEMENT_UNDO_DAYS = 7;
/** What a bot may spend on learning a day (reviews and episodes), in USD, unless a person sets it. */
export const DEFAULT_LEARNING_BUDGET_USD = 0.05;
/** The longest text an improvement may propose. */
export const IMPROVEMENT_MAX_CHARS = 300;

/**
 * Kinds "Keep all from this bot" may keep. Never `skill_edit` -- a change to
 * how a skill works always needs its own Keep -- and never an edit or a
 * forget, which change something a person already has.
 */
export const BATCH_KEEPABLE: ReadonlySet<ImprovementKind> = new Set<ImprovementKind>(['memory_add', 'lesson']);

/** True when a decided improvement can still be undone at `now` (ms). */
export function canUndo(i: Pick<Improvement, 'status' | 'decidedAt' | 'appliedRef'>, now: number): boolean {
  return (
    (i.status === 'kept' || i.status === 'edited') &&
    i.appliedRef !== null &&
    i.decidedAt !== null &&
    now - i.decidedAt <= IMPROVEMENT_UNDO_DAYS * 86_400_000
  );
}

/** True when a proposal has waited long enough to expire at `now` (ms). */
export function isStale(i: Pick<Improvement, 'status' | 'createdAt'>, now: number): boolean {
  return i.status === 'proposed' && now - i.createdAt > IMPROVEMENT_EXPIRE_DAYS * 86_400_000;
}

/**
 * Confidence as words, not a percentage: what a person can check. Counted
 * from the evidence a proposal cites, because that is what it is.
 */
export function confidenceWords(i: Pick<Improvement, 'evidence'>): string {
  const n = new Set(i.evidence.filter((e) => e.type !== 'run').map((e) => `${e.type}:${e.id}`)).size || i.evidence.length;
  if (n <= 1) return 'Seen once';
  if (n === 2) return 'Seen twice';
  return `Seen ${n} times`;
}

/** The kind as a person says it, for group headings. */
export const IMPROVEMENT_KIND_LABEL: Record<ImprovementKind, string> = {
  memory_add: 'New notes',
  memory_edit: 'Changes to notes',
  memory_forget: 'Notes to forget',
  lesson: 'Lessons',
  taste: 'Taste',
  skill_edit: 'Skill changes',
  autonomy_grant: 'Stop asking?',
};
