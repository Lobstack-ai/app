/**
 * Improvements on the daemon (bots that learn, step 2): keep, edit and keep,
 * reject, undo, and the sweep that expires what nobody decided on.
 *
 * A kept improvement is applied through the memory repo -- never by SQL of its
 * own -- so it leaves the trail a person's own edit leaves, with the
 * improvement's id on every event (`source: 'improvement'`). That id is how
 * Undo finds exactly what it changed. Taste keeps its own path (taste.ts) and
 * is reached from here too, so a taste card in the Improvements list does the
 * same thing as one in the Taste panel.
 *
 * Nothing here decides what to propose: that is review.ts and the taste
 * detectors. This only ever acts when a person says so.
 */

import {
  BATCH_KEEPABLE,
  canUndo,
  IMPROVEMENT_EXPIRE_DAYS,
  isTextBackedItem,
  type Id,
  type Improvement,
  type MemoryItem,
} from '@harness/core';
import { OWNER, type MemoryRepo, type Store } from '@harness/store';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import type { TasteService } from './taste.js';

export class ImprovementError extends Error {}

const FROM = (id: Id) => ({ source: 'improvement', sourceRef: id });
const SWEEP_MS = 60 * 60_000;

/** The words of a note: no bullet, no pin marker. What a card shows and a person edits. */
export const plainNote = (text: string): string => text.replace(/^\s*[-*+]\s+/, '').replace(/^\[pin\]\s*/i, '').trim();

export class ImprovementService {
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly store: Store,
    private readonly bus: EventBus,
    private readonly opts: { taste?: TasteService | null; userMemory?: MemoryRepo | null; now?: () => number } = {},
  ) {}

  /** The daily sweep: proposals older than 14 days become expired. Checked hourly. */
  start(): void {
    if (this.#timer) return;
    this.expire();
    this.#timer = setInterval(() => this.expire(), SWEEP_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  expire(): Improvement[] {
    try {
      const before = new Date(this.now() - IMPROVEMENT_EXPIRE_DAYS * 86_400_000).toISOString();
      const gone = this.store.improvements.expire(before);
      for (const botId of new Set(gone.map((g) => g.botId || null))) this.bus.emit('improvements.updated', { botId });
      return gone;
    } catch (err) {
      log().warn('improvements', 'could not expire old proposals', { err });
      return [];
    }
  }

  private require(id: Id): Improvement {
    const i = this.store.improvements.get(id);
    if (!i) throw new ImprovementError('That suggestion is gone.');
    return i;
  }

  private repoFor(i: Pick<Improvement, 'scope'>): MemoryRepo {
    if (i.scope !== 'user') return this.store.memory;
    if (!this.opts.userMemory) throw new ImprovementError('Your personal memory file could not be opened, so this cannot be changed right now.');
    return this.opts.userMemory;
  }

  private changed(i: Improvement, item?: MemoryItem | null): void {
    if (item) this.bus.emit('memory.changed', { scope: item.scope, scopeId: item.scopeId });
    if (item?.scope === 'bot') {
      const bot = this.store.bots.get(item.scopeId);
      if (bot) this.bus.emit('bot.updated', { bot });
    }
    this.bus.emit('improvements.updated', { botId: i.botId || null });
  }

  /**
   * Keep a proposal. With `text` that differs from what was proposed, it is
   * "Edit and keep": the person's words are applied, and the status says so.
   */
  keep(id: Id, text?: string, decidedBy = 'owner'): Improvement {
    const i = this.require(id);
    if (i.status !== 'proposed') throw new ImprovementError('That suggestion was already decided.');

    if (i.kind === 'taste') {
      if (!this.opts.taste) throw new ImprovementError('Taste is not available in this workspace.');
      this.opts.taste.keep(i.id, text);
      const after = this.require(id);
      this.changed(after);
      return after;
    }
    if (i.kind === 'skill_edit') {
      // Applied by step 3's skill versions once the two are joined; until then
      // the review never proposes one, so this is only ever a stale row.
      throw new ImprovementError('Skill changes cannot be kept yet.');
    }

    const words = (text ?? i.afterText).replace(/\s+/g, ' ').trim();
    if (!words && i.kind !== 'memory_forget') throw new ImprovementError('A note needs some words.');
    const edited = i.kind !== 'memory_forget' && words !== i.afterText.trim();
    const repo = this.repoFor(i);
    const from = FROM(i.id);

    const applied = this.store.tx((): { item: MemoryItem; ref: string } => {
      switch (i.kind) {
        case 'memory_add':
        case 'lesson': {
          if (!i.scopeId) throw new ImprovementError('That suggestion has nowhere to go.');
          const item = repo.create(
            {
              scope: i.scope,
              scopeId: i.scopeId,
              text: words,
              kind: i.kind === 'lesson' ? 'lesson' : 'fact',
              source: 'improvement',
              sourceRef: i.id,
              confidence: i.confidence,
              evidence: i.evidence,
            },
            OWNER,
          );
          return { item, ref: item.id };
        }
        case 'memory_edit': {
          const target = i.targetId ? repo.get(i.targetId) : undefined;
          if (!target || target.forgottenAt) throw new ImprovementError('The note it would change is gone.');
          const item = repo.edit(target.id, asLineLike(target, words), OWNER, null, from);
          return { item, ref: target.id };
        }
        case 'memory_forget': {
          const target = i.targetId ? repo.get(i.targetId) : undefined;
          if (!target || target.forgottenAt) throw new ImprovementError('The note it would forget is already gone.');
          const item = repo.forget(target.id, OWNER, null, from);
          return { item, ref: target.id };
        }
        default:
          throw new ImprovementError('That kind of suggestion cannot be kept here.');
      }
    });

    const decided = this.store.improvements.decide(i.id, edited ? 'edited' : 'kept', {
      ...(edited ? { afterText: words } : {}),
      decidedBy,
      appliedRef: applied.ref,
    });
    if (!decided) throw new ImprovementError('That suggestion was already decided.');
    this.changed(decided, applied.item);
    return decided;
  }

  reject(id: Id, decidedBy = 'owner'): Improvement {
    const i = this.require(id);
    if (i.status !== 'proposed') throw new ImprovementError('That suggestion was already decided.');
    if (i.kind === 'taste' && this.opts.taste) {
      this.opts.taste.dismiss(i.id);
      const after = this.require(id);
      this.changed(after);
      return after;
    }
    const r = this.store.improvements.decide(i.id, 'rejected', { decidedBy });
    if (!r) throw new ImprovementError('That suggestion was already decided.');
    this.changed(r);
    return r;
  }

  /** "Keep all from this bot": new notes and lessons only. A skill edit always needs its own Keep. */
  keepAll(botId: Id): Improvement[] {
    const waiting = this.store.improvements.list({ botId, statuses: ['proposed'], kinds: [...BATCH_KEEPABLE] });
    const kept: Improvement[] = [];
    for (const i of waiting) {
      if (!BATCH_KEEPABLE.has(i.kind)) continue; // belt and braces: the query already says so
      try {
        kept.push(this.keep(i.id));
      } catch (err) {
        log().info('improvements', 'skipped one in Keep all', { id: i.id, err });
      }
    }
    return kept;
  }

  /**
   * Put memory back as it was before a Keep, within 7 days:
   *   added    -> forgotten
   *   edited   -> the text before, from the event the Keep left
   *   forgotten -> restored
   */
  undo(id: Id): Improvement {
    const i = this.require(id);
    if (!canUndo(i, this.now())) {
      throw new ImprovementError(i.status === 'kept' || i.status === 'edited' ? 'It has been more than 7 days, so this can no longer be undone here. Edit the note in Memory instead.' : 'Only a kept suggestion can be undone.');
    }
    const repo = this.repoFor(i);
    const ref = i.appliedRef!;
    const from = FROM(i.id);
    const item = this.store.tx((): MemoryItem => {
      const current = repo.get(ref);
      if (!current) throw new ImprovementError('The note it changed is gone.');
      switch (i.kind) {
        case 'memory_add':
        case 'lesson':
        case 'taste':
          return current.forgottenAt ? current : repo.forget(ref, OWNER, null, from);
        case 'memory_forget':
          return current.forgottenAt ? repo.restore(ref, OWNER, from) : current;
        case 'memory_edit': {
          const edit = [...repo.events(ref)].reverse().find((e) => e.action === 'edit' && e.sourceRef === i.id);
          if (!edit || edit.before === null) throw new ImprovementError('The change it made is no longer in the note’s history.');
          if (current.forgottenAt) throw new ImprovementError('That note was forgotten since. Restore it in Memory first.');
          return repo.edit(ref, edit.before, OWNER, null, from);
        }
        default:
          throw new ImprovementError('That kind of change cannot be undone here.');
      }
    });
    const undone = this.store.improvements.markUndone(i.id);
    if (!undone) throw new ImprovementError('That suggestion was already undone.');
    this.changed(undone, item);
    return undone;
  }
}

/**
 * The person's words in the shape of the line they replace: a bullet stays a
 * bullet and a pinned note stays pinned. Text-backed notes are lines in a
 * text a person reads, and an edit from here should look like one made there.
 */
function asLineLike(target: MemoryItem, words: string): string {
  const bare = plainNote(words);
  if (!isTextBackedItem(target.scope, target.kind)) return bare;
  const bullet = /^\s*([-*+])\s+/.exec(target.text)?.[1];
  const pinned = /^\s*(?:[-*+]\s+)?\[pin\]/i.test(target.text);
  return `${bullet ? `${bullet} ` : ''}${pinned ? '[pin] ' : ''}${bare}`;
}

